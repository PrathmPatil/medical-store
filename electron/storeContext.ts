/**
 * Per-shop data isolation: each platform store gets its own SQLite file.
 * Hub (catalog) DB keeps users + platform_* tables; shop DBs hold medicines,
 * customers, sales, settings, sync state, etc.
 */
import Database from 'better-sqlite3';
import type { Database as DatabaseType } from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { CENTRAL_API_URL } from './central';
import {
  sealInactiveStoreFiles,
  sealStoreDatabaseFile,
  unsealStoreDatabaseFile,
} from './dbCrypto';

export const SHOP_DATA_TABLES = [
  'settings',
  'medicines',
  'batches',
  'suppliers',
  'purchases',
  'purchase_items',
  'supplier_payments',
  'customers',
  'sales',
  'sale_items',
  'sale_returns',
  'sale_return_items',
  'stock_ledger',
  'audit_events',
  'parked_carts',
  'sale_payments',
  'stock_counts',
  'stock_count_lines',
  'purchase_orders',
  'purchase_order_lines',
  'supplier_returns',
  'supplier_return_lines',
  'invoice_scans',
  'sync_outbox',
  'sync_inbox',
  'cloud_feature_flags',
  'local_tenant',
] as const;

type CatalogApi = {
  getCatalogDb: () => DatabaseType;
  getUserDataDir: () => string;
  runShopSchema: (db: DatabaseType) => void;
};

let catalogApi: CatalogApi | null = null;
let shopDb: DatabaseType | null = null;
let activeStoreId: number | null = null;

export function bindCatalogApi(api: CatalogApi) {
  catalogApi = api;
}

export function getStoreDbDir() {
  if (!catalogApi) throw new Error('Store context not bound');
  const dir = path.join(catalogApi.getUserDataDir(), 'shops');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getStoreDbPath(storeId: number) {
  return path.join(getStoreDbDir(), `store-${storeId}.db`);
}

export function getActiveStoreId() {
  return activeStoreId;
}

export function getActiveShopDb(): DatabaseType | null {
  return shopDb;
}

/** Open (or create) a shop DB and make it the active getDb() target. */
export function activateStoreDatabase(storeId: number): DatabaseType {
  if (!catalogApi) throw new Error('Store context not bound');
  if (activeStoreId === storeId && shopDb) return shopDb;

  clearStoreDatabase();

  const dbPath = getStoreDbPath(storeId);
  unsealStoreDatabaseFile(storeId, dbPath);
  // Keep other shops sealed on disk so their data is not readable while this shop is open.
  sealInactiveStoreFiles(getStoreDbDir(), storeId);

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  // Users live in the hub catalog; shop FKs to users/id are informational only.
  db.pragma('foreign_keys = OFF');
  catalogApi.runShopSchema(db);
  shopDb = db;
  activeStoreId = storeId;
  applyStoreIdentity(storeId);
  return db;
}

export function clearStoreDatabase() {
  const closingId = activeStoreId;
  const closingPath = closingId != null ? getStoreDbPath(closingId) : null;
  if (shopDb) {
    try {
      shopDb.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* ignore */
    }
    try {
      shopDb.close();
    } catch {
      /* ignore */
    }
  }
  shopDb = null;
  activeStoreId = null;
  if (closingId != null && closingPath) {
    try {
      sealStoreDatabaseFile(closingId, closingPath);
    } catch (err) {
      console.error(`[storeContext] seal store-${closingId} failed:`, err);
    }
  }
}

/** Seal every shop DB (call on app quit). */
export function sealAllStoreDatabases() {
  clearStoreDatabase();
  if (!catalogApi) return;
  sealInactiveStoreFiles(getStoreDbDir(), null);
}

function applyStoreIdentity(storeId: number) {
  if (!catalogApi || !shopDb) return;
  const store = catalogApi
    .getCatalogDb()
    .prepare(
      `SELECT id, code, name, shop_code, cloud_organization_id FROM platform_stores WHERE id = ?`
    )
    .get(storeId) as
    | {
        id: number;
        code: string;
        name: string;
        shop_code?: string | null;
        cloud_organization_id?: string | null;
      }
    | undefined;
  if (!store) return;

  const upsert = shopDb.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  upsert.run('shop_name', store.name || 'Pharmacy');
  upsert.run('store_code', store.code || `SHOP-${storeId}`);

  const tenant = shopDb.prepare(`SELECT id FROM local_tenant WHERE id = 1`).get();
  if (!tenant) {
    shopDb
      .prepare(
        `INSERT INTO local_tenant (id, organization_name, store_code, shop_code, cloud_organization_id, api_base_url)
         VALUES (1, ?, ?, ?, ?, ?)`
      )
      .run(
        store.name,
        store.code,
        store.shop_code || null,
        store.cloud_organization_id || null,
        CENTRAL_API_URL
      );
  } else {
    shopDb
      .prepare(
        `UPDATE local_tenant SET
           organization_name = ?,
           store_code = ?,
           shop_code = COALESCE(?, shop_code),
           cloud_organization_id = COALESCE(?, cloud_organization_id),
           api_base_url = COALESCE(NULLIF(trim(api_base_url), ''), ?),
           updated_at = datetime('now','localtime')
         WHERE id = 1`
      )
      .run(
        store.name,
        store.code,
        store.shop_code || null,
        store.cloud_organization_id || null,
        CENTRAL_API_URL
      );
  }
}

/** Ensure empty shop DB exists for a newly created store. */
export function ensureStoreDatabase(storeId: number) {
  const was = activeStoreId;
  activateStoreDatabase(storeId);
  if (was != null && was !== storeId) {
    activateStoreDatabase(was);
  } else if (was == null) {
    clearStoreDatabase();
  }
}

/**
 * One-time: move mixed hub business data into the first store's DB;
 * other stores start empty. Link login users to store_id.
 */
export function migrateSharedDataIntoStoreDatabases() {
  if (!catalogApi) return;
  const catalog = catalogApi.getCatalogDb();

  const meta = catalog.prepare(`SELECT value FROM settings WHERE key = 'per_store_db_v1'`).get() as
    | { value?: string }
    | undefined;
  if (meta?.value === '1') {
    backfillUserStoreIds(catalog);
    return;
  }

  ensurePlatformStoresReadable(catalog);
  backfillUserStoreIds(catalog);

  const stores = catalog
    .prepare(`SELECT id FROM platform_stores ORDER BY id ASC`)
    .all() as { id: number }[];

  if (stores.length === 0) {
    catalog
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('per_store_db_v1', '1')
         ON CONFLICT(key) DO UPDATE SET value = '1'`
      )
      .run();
    return;
  }

  // Prepare every store DB (empty schema)
  for (const s of stores) {
    const p = getStoreDbPath(s.id);
    if (!fs.existsSync(p)) {
      const db = new Database(p);
      db.pragma('journal_mode = WAL');
      catalogApi.runShopSchema(db);
      db.close();
    } else {
      const db = new Database(p);
      catalogApi.runShopSchema(db);
      db.close();
    }
  }

  const firstId = stores[0].id;
  const firstPath = getStoreDbPath(firstId);
  const attachName = 'shopdest';

  // Copy business rows from catalog → first store only (legacy mixed data)
  catalog.exec(`ATTACH DATABASE '${firstPath.replace(/'/g, "''")}' AS ${attachName}`);
  try {
    for (const table of SHOP_DATA_TABLES) {
      const exists = catalog
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`)
        .get(table);
      if (!exists) continue;
      const destExists = catalog
        .prepare(
          `SELECT name FROM ${attachName}.sqlite_master WHERE type='table' AND name = ?`
        )
        .get(table);
      if (!destExists) continue;

      const countRow = catalog.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
      if (!countRow.c) continue;

      const destCount = catalog
        .prepare(`SELECT COUNT(*) as c FROM ${attachName}.${table}`)
        .get() as { c: number };
      if (destCount.c > 0) continue; // already migrated

      try {
        catalog.exec(`INSERT INTO ${attachName}.${table} SELECT * FROM main.${table}`);
      } catch (err) {
        console.error(`[storeContext] copy ${table} failed:`, err);
      }
    }
  } finally {
    catalog.exec(`DETACH DATABASE ${attachName}`);
  }

  // Clear hub copies so catalog getDb() without store context is empty of shop data
  for (const table of [...SHOP_DATA_TABLES].reverse()) {
    const exists = catalog
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`)
      .get(table);
    if (!exists) continue;
    try {
      if (table === 'local_tenant') {
        catalog.prepare(`DELETE FROM local_tenant`).run();
      } else if (table === 'settings') {
        catalog
          .prepare(
            `DELETE FROM settings WHERE key NOT IN ('per_store_db_v1')`
          )
          .run();
      } else {
        catalog.prepare(`DELETE FROM ${table}`).run();
      }
    } catch (err) {
      console.error(`[storeContext] clear ${table} failed:`, err);
    }
  }

  // Re-seed minimal hub marker + default tenant placeholder for platform owner context
  catalog
    .prepare(
      `INSERT INTO settings (key, value) VALUES ('per_store_db_v1', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1'`
    )
    .run();
  catalog
    .prepare(
      `INSERT INTO settings (key, value) VALUES ('shop_name', 'PharmaCounter')
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run();

  // Apply identity into each store DB
  for (const s of stores) {
    activateStoreDatabase(s.id);
  }
  clearStoreDatabase();
}

function ensurePlatformStoresReadable(catalog: Database.Database) {
  catalog.exec(`
    CREATE TABLE IF NOT EXISTS platform_stores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      owner_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      plan_id INTEGER,
      subscribed_until TEXT,
      credit_balance REAL NOT NULL DEFAULT 0,
      login_username TEXT,
      login_user_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
}

function backfillUserStoreIds(catalog: Database.Database) {
  const cols = catalog.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === 'store_id')) {
    catalog.exec(`ALTER TABLE users ADD COLUMN store_id INTEGER`);
  }
  catalog.exec(`
    UPDATE users
    SET store_id = (
      SELECT s.id FROM platform_stores s WHERE s.login_user_id = users.id LIMIT 1
    )
    WHERE store_id IS NULL
      AND EXISTS (SELECT 1 FROM platform_stores s WHERE s.login_user_id = users.id)
  `);
}

export function resolveStoreIdForUser(userId: number): number | null {
  if (!catalogApi) return null;
  const catalog = catalogApi.getCatalogDb();
  const byLogin = catalog
    .prepare(`SELECT id FROM platform_stores WHERE login_user_id = ?`)
    .get(userId) as { id: number } | undefined;
  if (byLogin?.id) return byLogin.id;

  const cols = catalog.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  if (cols.some((c) => c.name === 'store_id')) {
    const u = catalog.prepare(`SELECT store_id FROM users WHERE id = ?`).get(userId) as
      | { store_id?: number | null }
      | undefined;
    if (u?.store_id) return Number(u.store_id);
  }
  return null;
}
