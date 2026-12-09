import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import { app } from 'electron';
import { hashPassword, verifyPassword } from './crypto';
import { CENTRAL_API_URL } from './central';
import {
  activateStoreDatabase,
  bindCatalogApi,
  clearStoreDatabase,
  ensureStoreDatabase,
  getActiveShopDb,
  getActiveStoreId,
  migrateSharedDataIntoStoreDatabases,
  resolveStoreIdForUser,
  sealAllStoreDatabases,
} from './storeContext';

export {
  activateStoreDatabase,
  clearStoreDatabase,
  ensureStoreDatabase,
  getActiveStoreId,
  resolveStoreIdForUser,
  sealAllStoreDatabases,
};

let catalogDb: Database.Database | null = null;
let serviceDb: Database.Database | null = null;

export function getUserDataDir() {
  const userData = app.getPath('userData');
  if (!fs.existsSync(userData)) fs.mkdirSync(userData, { recursive: true });
  return userData;
}

/** @deprecated use getLocalDbPath — kept for backup of legacy single-file DBs */
export function getDbPath() {
  return getLocalDbPath();
}

export function getLegacyDbPath() {
  return path.join(getUserDataDir(), 'medical-store.db');
}

export function getLocalDbPath() {
  return path.join(getUserDataDir(), 'medical-store.local.db');
}

export function getServiceDbPath() {
  return path.join(getUserDataDir(), 'medical-store.service.db');
}

/** Hub DB: users + platform_* (always open). */
export function getCatalogDb(): Database.Database {
  if (!catalogDb) throw new Error('Catalog database not initialized');
  return catalogDb;
}

/**
 * Active shop DB when a store login is in session; otherwise hub catalog.
 * Shop business IPC should run only after activateStoreDatabase().
 */
export function getLocalDb(): Database.Database {
  return getActiveShopDb() || getCatalogDb();
}

export function getServiceDb(): Database.Database {
  if (!serviceDb) throw new Error('Service database not initialized');
  return serviceDb;
}

/** Compatibility alias — active shop data (or catalog when no shop selected). */
export function getDb(): Database.Database {
  return getLocalDb();
}

function isUsableSqliteFile(filePath: string) {
  if (!fs.existsSync(filePath)) return false;
  try {
    if (fs.statSync(filePath).size < 100) return false;
  } catch {
    return false;
  }
  return true;
}

/** Run full shop-data schema+migrations against any DB connection (hub or store file). */
export function runShopSchema(db: Database.Database) {
  const prev = catalogDb;
  // Temporarily point helpers that call getLocalDb/getCatalog at this db via catalog slot
  // only when initializing a standalone shop file (catalog already open).
  const useTemp = db !== catalogDb;
  if (useTemp) {
    // run migrations with an explicit db by swapping getLocalDb target through a closure:
    runSchemaOn(db);
    return;
  }
  initLocalSchema();
  migrateInventoryExtensions();
  migrateOpsExtensions();
  migrateSaasPrepExtensions();
  migrateInvoiceScanExtensions();
  void prev;
}

function runSchemaOn(db: Database.Database) {
  // Re-bind local helpers by temporarily setting catalogDb is unsafe.
  // Inline: assign to a module-level override.
  schemaTargetOverride = db;
  try {
    initLocalSchema();
    migrateInventoryExtensions();
    migrateOpsExtensions();
    migrateSaasPrepExtensions();
    migrateInvoiceScanExtensions();
  } finally {
    schemaTargetOverride = null;
  }
}

let schemaTargetOverride: Database.Database | null = null;

function schemaDb(): Database.Database {
  return schemaTargetOverride || getLocalDb();
}

export function initDatabase() {
  migrateLegacyIfNeeded();
  repairEmptyServiceDb();

  catalogDb = new Database(getLocalDbPath());
  catalogDb.pragma('journal_mode = WAL');
  catalogDb.pragma('foreign_keys = ON');

  serviceDb = new Database(getServiceDbPath());
  serviceDb.pragma('journal_mode = WAL');
  serviceDb.pragma('foreign_keys = ON');

  bindCatalogApi({
    getCatalogDb,
    getUserDataDir,
    runShopSchema: (db) => runSchemaOn(db),
  });

  recoverFailedUserMigration();
  initLocalSchema();
  migrateUsersSchema();
  migrateInventoryExtensions();
  migrateOpsExtensions();
  migrateSaasPrepExtensions();
  migrateInvoiceScanExtensions();
  ensureUsersStoreIdColumn();
  initServiceSchema();
  migrateServiceDeliveryExtensions();
  seedDefaults();
  syncUsersToService();
  migrateSharedFromLegacyLocal();
  migrateSharedDataIntoStoreDatabases();
  // Ensure no plaintext shop DB sits on disk after boot/migration.
  try {
    sealAllStoreDatabases();
  } catch (err) {
    console.error('[db] sealAllStoreDatabases failed:', err);
  }
}

function ensureUsersStoreIdColumn() {
  const db = getCatalogDb();
  const cols = db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === 'store_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN store_id INTEGER`);
  }
}

/** Remove blank/corrupt service DB so schema can be created fresh */
function repairEmptyServiceDb() {
  const servicePath = getServiceDbPath();
  if (!fs.existsSync(servicePath)) return;
  if (isUsableSqliteFile(servicePath)) {
    // File may exist but lack required tables (failed mid-init)
    try {
      const probe = new Database(servicePath, { readonly: true, fileMustExist: true });
      const hasDeliveries = probe
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='deliveries'`)
        .get();
      probe.close();
      if (hasDeliveries) return;
    } catch {
      /* recreate below */
    }
  }
  try {
    fs.unlinkSync(servicePath);
  } catch {
    /* locked — initServiceSchema CREATE IF NOT EXISTS still helps if openable */
  }
  for (const suffix of ['-wal', '-shm']) {
    try {
      fs.unlinkSync(servicePath + suffix);
    } catch {
      /* ignore */
    }
  }
}

function migrateLegacyIfNeeded() {
  const legacy = getLegacyDbPath();
  const localPath = getLocalDbPath();
  const servicePath = getServiceDbPath();

  // Prefer legacy single-file DB when dual local is missing
  if (!isUsableSqliteFile(localPath) && isUsableSqliteFile(legacy)) {
    fs.copyFileSync(legacy, localPath);
    const bak = `${legacy}.bak`;
    if (!fs.existsSync(bak)) {
      try {
        fs.renameSync(legacy, bak);
      } catch {
        try {
          fs.copyFileSync(legacy, bak);
        } catch {
          /* keep legacy as fallback */
        }
      }
    }
  }

  // Ignore unusable empty service placeholder from a failed earlier boot
  if (fs.existsSync(servicePath) && !isUsableSqliteFile(servicePath)) {
    try {
      fs.unlinkSync(servicePath);
    } catch {
      /* ignore */
    }
  }
}

function initLocalSchema() {
  const db = schemaDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS medicines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      generic_name TEXT,
      manufacturer TEXT,
      category TEXT,
      hsn TEXT,
      barcode TEXT,
      reorder_level INTEGER NOT NULL DEFAULT 10,
      unit TEXT DEFAULT 'strip',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      medicine_id INTEGER NOT NULL REFERENCES medicines(id),
      batch_no TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      mrp REAL NOT NULL,
      purchase_price REAL NOT NULL,
      qty INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(medicine_id, batch_no)
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      address TEXT,
      gstin TEXT,
      balance REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'shop', 'supplier', 'delivery', 'cashier')),
      supplier_id INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT NOT NULL,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      purchase_date TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      paid REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      medicine_id INTEGER NOT NULL REFERENCES medicines(id),
      batch_id INTEGER REFERENCES batches(id),
      batch_no TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      qty INTEGER NOT NULL,
      purchase_price REAL NOT NULL,
      mrp REAL NOT NULL,
      tax_percent REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      amount REAL NOT NULL,
      payment_date TEXT NOT NULL,
      method TEXT DEFAULT 'cash',
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT NOT NULL UNIQUE,
      customer_id INTEGER REFERENCES customers(id),
      sale_date TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      paid REAL NOT NULL DEFAULT 0,
      payment_method TEXT DEFAULT 'cash',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      medicine_id INTEGER NOT NULL REFERENCES medicines(id),
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      batch_no TEXT NOT NULL,
      qty INTEGER NOT NULL,
      mrp REAL NOT NULL,
      discount REAL NOT NULL DEFAULT 0,
      tax_percent REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sale_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      credit_note_no TEXT NOT NULL UNIQUE,
      sale_id INTEGER NOT NULL REFERENCES sales(id),
      return_date TEXT NOT NULL,
      total REAL NOT NULL DEFAULT 0,
      reason TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sale_return_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_id INTEGER NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
      sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
      medicine_id INTEGER NOT NULL REFERENCES medicines(id),
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      qty INTEGER NOT NULL,
      line_total REAL NOT NULL
    );

    -- Legacy tables may exist after single-db copy; kept for one-time migration only
    CREATE TABLE IF NOT EXISTS deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER,
      customer_name TEXT NOT NULL,
      phone TEXT,
      address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      assigned_to INTEGER,
      notes TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS chat_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL UNIQUE,
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL,
      sender_role TEXT NOT NULL,
      sender_user_id INTEGER,
      body TEXT NOT NULL,
      via TEXT NOT NULL DEFAULT 'app',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      read_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_batches_medicine ON batches(medicine_id);
    CREATE INDEX IF NOT EXISTS idx_batches_expiry ON batches(expiry_date);
    CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
    CREATE INDEX IF NOT EXISTS idx_medicines_name ON medicines(name);

    CREATE TABLE IF NOT EXISTS stock_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      medicine_id INTEGER NOT NULL,
      batch_id INTEGER,
      batch_no TEXT,
      movement_type TEXT NOT NULL,
      qty_delta INTEGER NOT NULL,
      qty_after INTEGER,
      source_type TEXT,
      source_id INTEGER,
      reason TEXT,
      actor_id INTEGER,
      occurred_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_username TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id INTEGER,
      detail TEXT,
      occurred_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_stock_ledger_batch ON stock_ledger(batch_id);
    CREATE INDEX IF NOT EXISTS idx_stock_ledger_time ON stock_ledger(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_events(occurred_at);
  `);
}

/** Batch status + ensure ledger/audit exist on upgraded DBs */
function migrateInventoryExtensions() {
  const db = schemaDb();
  const cols = db.prepare('PRAGMA table_info(batches)').all() as { name: string }[];
  if (cols.length && !cols.some((c) => c.name === 'status')) {
    db.exec(
      `ALTER TABLE batches ADD COLUMN status TEXT NOT NULL DEFAULT 'ok'`
    );
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS stock_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      medicine_id INTEGER NOT NULL,
      batch_id INTEGER,
      batch_no TEXT,
      movement_type TEXT NOT NULL,
      qty_delta INTEGER NOT NULL,
      qty_after INTEGER,
      source_type TEXT,
      source_id INTEGER,
      reason TEXT,
      actor_id INTEGER,
      occurred_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_username TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id INTEGER,
      detail TEXT,
      occurred_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
}

/** Catalog fields, parked carts, POs, stocktakes, voids, supplier returns */
function migrateOpsExtensions() {
  const db = schemaDb();

  const addCol = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (cols.length && !cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  };

  addCol('medicines', 'strength', 'strength TEXT');
  addCol('medicines', 'dosage_form', 'dosage_form TEXT');
  addCol('medicines', 'storage_temp', 'storage_temp TEXT');
  addCol('medicines', 'high_risk', 'high_risk INTEGER NOT NULL DEFAULT 0');
  addCol('sales', 'status', `status TEXT NOT NULL DEFAULT 'posted'`);
  addCol('sales', 'void_reason', 'void_reason TEXT');
  addCol('sales', 'voided_at', 'voided_at TEXT');
  addCol('sales', 'voided_by', 'voided_by INTEGER');
  addCol('customers', 'credit_limit', 'credit_limit REAL NOT NULL DEFAULT 0');
  addCol('customers', 'loyalty_points', 'loyalty_points INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE TABLE IF NOT EXISTS parked_carts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT,
      payload TEXT NOT NULL,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sale_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      method TEXT NOT NULL,
      amount REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS stock_counts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','cancelled')),
      notes TEXT,
      created_by INTEGER,
      posted_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      posted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_count_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      count_id INTEGER NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
      batch_id INTEGER NOT NULL,
      medicine_id INTEGER NOT NULL,
      batch_no TEXT,
      system_qty INTEGER NOT NULL,
      counted_qty INTEGER NOT NULL,
      variance INTEGER NOT NULL,
      reason TEXT
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_no TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('draft','ordered','partial','received','cancelled')),
      expected_date TEXT,
      notes TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      received_at TEXT
    );

    CREATE TABLE IF NOT EXISTS purchase_order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      medicine_id INTEGER NOT NULL REFERENCES medicines(id),
      qty_ordered INTEGER NOT NULL,
      qty_received INTEGER NOT NULL DEFAULT 0,
      purchase_price REAL NOT NULL DEFAULT 0,
      mrp REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS supplier_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_no TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      status TEXT NOT NULL DEFAULT 'posted',
      total REAL NOT NULL DEFAULT 0,
      reason TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS supplier_return_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_id INTEGER NOT NULL REFERENCES supplier_returns(id) ON DELETE CASCADE,
      medicine_id INTEGER NOT NULL,
      batch_id INTEGER NOT NULL,
      batch_no TEXT,
      qty INTEGER NOT NULL,
      purchase_price REAL NOT NULL,
      line_total REAL NOT NULL
    );
  `);

  // Expand users.role CHECK for shop roles + platform owner
  const usersSql = (
    db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='users'`).get() as
      | { sql?: string }
      | undefined
  )?.sql || '';
  const needsRoleExpand =
    !!usersSql &&
    (!usersSql.includes("'pharmacist'") || !usersSql.includes("'platform_owner'"));
  if (needsRoleExpand) {
    db.pragma('foreign_keys = OFF');
    try {
      db.exec(`
        CREATE TABLE users_roles_mig (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN (
            'admin','shop','supplier','delivery','cashier',
            'pharmacist','inventory','accountant','platform_owner'
          )),
          supplier_id INTEGER,
          active INTEGER NOT NULL DEFAULT 1,
          must_change_password INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        INSERT INTO users_roles_mig
          (id, username, password_hash, full_name, role, supplier_id, active, must_change_password, created_at)
        SELECT id, username, password_hash, full_name, role, supplier_id, active, must_change_password, created_at
        FROM users;
        DROP TABLE users;
        ALTER TABLE users_roles_mig RENAME TO users;
      `);
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
}

/**
 * Prepare desktop DB for future cloud sync / multi-branch without requiring SaaS yet.
 * Default org/branch/store = local single-pharmacy identity.
 */
function migrateSaasPrepExtensions() {
  const db = schemaDb();
  const addCol = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (cols.length && !cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  };

  db.exec(`
    CREATE TABLE IF NOT EXISTS local_tenant (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      organization_code TEXT NOT NULL DEFAULT 'local-shop',
      organization_name TEXT NOT NULL DEFAULT 'Local Pharmacy',
      branch_code TEXT NOT NULL DEFAULT 'MAIN',
      store_code TEXT NOT NULL DEFAULT 'STORE1',
      cloud_organization_id TEXT,
      cloud_branch_id TEXT,
      cloud_store_id TEXT,
      sync_enabled INTEGER NOT NULL DEFAULT 0,
      api_base_url TEXT,
      device_id TEXT,
      last_pull_cursor INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sync_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT NOT NULL UNIQUE,
      operation_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','sent','accepted','rejected','conflict','review_required')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      server_response TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sync_inbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cursor_id INTEGER NOT NULL,
      change_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      applied INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(cursor_id)
    );

    CREATE TABLE IF NOT EXISTS cloud_feature_flags (
      feature_key TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      limit_value INTEGER,
      source TEXT NOT NULL DEFAULT 'local',
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);

  addCol('sales', 'operation_id', 'operation_id TEXT');
  addCol('sales', 'sync_status', `sync_status TEXT NOT NULL DEFAULT 'local_only'`);
  addCol('local_tenant', 'last_audit_sync_id', 'last_audit_sync_id INTEGER NOT NULL DEFAULT 0');
  addCol('local_tenant', 'last_online_at', 'last_online_at TEXT');
  addCol('local_tenant', 'last_sync_at', 'last_sync_at TEXT');
  addCol('local_tenant', 'last_sync_error', 'last_sync_error TEXT');
  addCol('local_tenant', 'messaging_active', 'messaging_active INTEGER NOT NULL DEFAULT 0');
  addCol('local_tenant', 'shop_code', 'shop_code TEXT');

  const hasTenant = db.prepare(`SELECT id FROM local_tenant WHERE id = 1`).get();
  if (!hasTenant) {
    db.prepare(
      `INSERT INTO local_tenant (id, organization_name, api_base_url) VALUES (1, ?, ?)`
    ).run(
      (
        db.prepare(`SELECT value FROM settings WHERE key = 'shop_name'`).get() as
          | { value?: string }
          | undefined
      )?.value || 'Local Pharmacy',
      CENTRAL_API_URL
    );
  }

  db.prepare(
    `UPDATE local_tenant
     SET api_base_url = ?,
         updated_at = datetime('now','localtime')
     WHERE id = 1
       AND (
         api_base_url IS NULL OR trim(api_base_url) = ''
         OR api_base_url LIKE 'http://localhost%'
         OR api_base_url LIKE 'http://127.%'
         OR api_base_url LIKE 'http://192.168.%'
         OR api_base_url LIKE 'http://10.%'
         OR api_base_url LIKE 'http://172.%'
       )`
  ).run(CENTRAL_API_URL);

  const flags = [
    ['multi_branch', 0],
    ['mfa', 0],
    ['cloud_sync', 0],
    ['whatsapp_business_api', 0],
    ['payment_gateway', 0],
    ['prescriptions', 0],
    ['hospital_module', 0],
    ['api_webhooks', 0],
  ] as const;
  const upsertFlag = db.prepare(
    `INSERT INTO cloud_feature_flags (feature_key, enabled)
     VALUES (?, ?)
     ON CONFLICT(feature_key) DO NOTHING`
  );
  for (const [key, enabled] of flags) upsertFlag.run(key, enabled);
}

/** Invoice photo OCR → purchase import */
function migrateInvoiceScanExtensions() {
  const db = schemaDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      image_path TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'file'
        CHECK(source IN ('camera','file','share')),
      raw_ocr_text TEXT,
      extracted_json TEXT,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('draft','confirmed','discarded')),
      purchase_id INTEGER,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_invoice_scans_status ON invoice_scans(status);
  `);

  const addCol = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (cols.length && !cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  };
  addCol('purchases', 'discount', 'discount REAL NOT NULL DEFAULT 0');
  addCol('purchase_items', 'free_qty', 'free_qty INTEGER NOT NULL DEFAULT 0');
  addCol('batches', 'supplier_id', 'supplier_id INTEGER');
}

/** Expand delivery statuses + POD fields without breaking existing rows */
function migrateServiceDeliveryExtensions() {
  const db = getServiceDb();
  const sqlRow = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='deliveries'`)
    .get() as { sql?: string } | undefined;
  const sql = sqlRow?.sql || '';
  const needsStatusExpand =
    sql.includes('deliveries') &&
    !sql.includes("'failed'") &&
    !sql.includes("'accepted'");

  if (needsStatusExpand) {
    db.pragma('foreign_keys = OFF');
    try {
      db.exec(`
        CREATE TABLE deliveries_mig (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL CHECK(kind IN ('shop_retail', 'supplier_store')) DEFAULT 'shop_retail',
          sale_id INTEGER,
          supplier_id INTEGER,
          customer_id INTEGER,
          customer_type TEXT NOT NULL CHECK(customer_type IN ('retail', 'store')) DEFAULT 'retail',
          customer_name TEXT NOT NULL,
          phone TEXT,
          address TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK(status IN ('pending','assigned','accepted','picked','out','delivered','failed','returned','cancelled')),
          assigned_to INTEGER,
          notes TEXT,
          proof_notes TEXT,
          failure_reason TEXT,
          created_by INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        INSERT INTO deliveries_mig
          (id, kind, sale_id, supplier_id, customer_id, customer_type, customer_name, phone, address,
           status, assigned_to, notes, created_by, created_at, updated_at)
        SELECT id, kind, sale_id, supplier_id, customer_id, customer_type, customer_name, phone, address,
           CASE status
             WHEN 'out' THEN 'out'
             WHEN 'delivered' THEN 'delivered'
             WHEN 'cancelled' THEN 'cancelled'
             ELSE 'pending'
           END,
           assigned_to, notes, created_by, created_at, updated_at
        FROM deliveries;
        DROP TABLE deliveries;
        ALTER TABLE deliveries_mig RENAME TO deliveries;
        CREATE INDEX IF NOT EXISTS idx_svc_deliveries_status ON deliveries(status);
      `);
    } finally {
      db.pragma('foreign_keys = ON');
    }
  } else {
    const cols = db.prepare('PRAGMA table_info(deliveries)').all() as { name: string }[];
    if (cols.length && !cols.some((c) => c.name === 'proof_notes')) {
      db.exec(`ALTER TABLE deliveries ADD COLUMN proof_notes TEXT`);
    }
    if (cols.length && !cols.some((c) => c.name === 'failure_reason')) {
      db.exec(`ALTER TABLE deliveries ADD COLUMN failure_reason TEXT`);
    }
  }
}

function initServiceSchema() {
  const db = getServiceDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org_type TEXT NOT NULL CHECK(org_type IN ('shop', 'supplier')),
      name TEXT NOT NULL,
      local_supplier_id INTEGER,
      phone TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL,
      supplier_id INTEGER,
      phone TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS supplier_customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      address TEXT,
      kind TEXT NOT NULL CHECK(kind IN ('loose', 'store')) DEFAULT 'loose',
      linked_shop_name TEXT,
      notes TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK(kind IN ('shop_retail', 'supplier_store')) DEFAULT 'shop_retail',
      sale_id INTEGER,
      supplier_id INTEGER,
      customer_id INTEGER,
      customer_type TEXT NOT NULL CHECK(customer_type IN ('retail', 'store')) DEFAULT 'retail',
      customer_name TEXT NOT NULL,
      phone TEXT,
      address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending', 'out', 'delivered', 'cancelled')),
      assigned_to INTEGER,
      notes TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS chat_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS chat_participants (
      thread_id INTEGER NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (thread_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL,
      sender_user_id INTEGER,
      body TEXT NOT NULL,
      via TEXT NOT NULL DEFAULT 'app' CHECK(via IN ('app', 'whatsapp')),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      read_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_svc_deliveries_status ON deliveries(status);
    CREATE INDEX IF NOT EXISTS idx_svc_supplier_customers ON supplier_customers(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_svc_chat_messages_thread ON chat_messages(thread_id);
    CREATE INDEX IF NOT EXISTS idx_svc_chat_participants_user ON chat_participants(user_id);
  `);

  seedServiceParties();
}

function seedServiceParties() {
  const svc = getServiceDb();
  const local = getLocalDb();
  const shopName =
    (local.prepare(`SELECT value FROM settings WHERE key = 'shop_name'`).get() as { value?: string } | undefined)
      ?.value || 'Medical Shop';

  const hasShop = svc
    .prepare(`SELECT id FROM parties WHERE org_type = 'shop' LIMIT 1`)
    .get();
  if (!hasShop) {
    svc.prepare(`INSERT INTO parties (org_type, name) VALUES ('shop', ?)`).run(shopName);
  }

  const suppliers = local.prepare(`SELECT id, name, phone, active FROM suppliers`).all() as {
    id: number;
    name: string;
    phone?: string;
    active: number;
  }[];
  const upsert = svc.prepare(
    `INSERT INTO parties (org_type, name, local_supplier_id, phone, active)
     SELECT 'supplier', ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM parties WHERE local_supplier_id = ?)`
  );
  for (const s of suppliers) {
    upsert.run(s.name, s.id, s.phone || null, s.active, s.id);
  }
}

/** Mirror local auth users into service DB for chat/delivery joins */
export function syncUsersToService() {
  const catalog = getCatalogDb();
  const svc = getServiceDb();
  const users = catalog
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.supplier_id, u.active
       FROM users u`
    )
    .all() as {
    id: number;
    username: string;
    full_name: string;
    role: string;
    supplier_id: number | null;
    active: number;
  }[];

  const settingsDb = getActiveShopDb() || catalog;
  const shopWhatsApp =
    (
      settingsDb.prepare(`SELECT value FROM settings WHERE key = 'shop_whatsapp'`).get() as
        | { value?: string }
        | undefined
    )?.value ||
    (
      settingsDb.prepare(`SELECT value FROM settings WHERE key = 'shop_phone'`).get() as
        | { value?: string }
        | undefined
    )?.value ||
    null;

  const upsert = svc.prepare(
    `INSERT INTO users (id, username, full_name, role, supplier_id, phone, active)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       username = excluded.username,
       full_name = excluded.full_name,
       role = excluded.role,
       supplier_id = excluded.supplier_id,
       phone = COALESCE(excluded.phone, users.phone),
       active = excluded.active`
  );
  const tx = svc.transaction(() => {
    for (const u of users) {
      let phone: string | null = null;
      if (u.role === 'admin' || u.role === 'shop') phone = shopWhatsApp;
      upsert.run(u.id, u.username, u.full_name, u.role, u.supplier_id, phone, u.active);
    }
  });
  tx();
}

function migrateSharedFromLegacyLocal() {
  const svc = getServiceDb();
  const done = svc.prepare(`SELECT value FROM meta WHERE key = 'migrated_shared_v1'`).get() as
    | { value: string }
    | undefined;
  if (done) return;

  const local = getLocalDb();

  // Move legacy deliveries → service
  try {
    const rows = local
      .prepare(
        `SELECT id, sale_id, customer_name, phone, address, status, assigned_to, notes, created_by, created_at, updated_at
         FROM deliveries`
      )
      .all() as Array<Record<string, unknown>>;
    const insert = svc.prepare(
      `INSERT OR IGNORE INTO deliveries
       (id, kind, sale_id, supplier_id, customer_id, customer_type, customer_name, phone, address, status, assigned_to, notes, created_by, created_at, updated_at)
       VALUES (?, 'shop_retail', ?, NULL, NULL, 'retail', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const tx = svc.transaction(() => {
      for (const r of rows) {
        insert.run(
          r.id,
          r.sale_id ?? null,
          r.customer_name,
          r.phone ?? null,
          r.address,
          r.status || 'pending',
          r.assigned_to ?? null,
          r.notes ?? null,
          r.created_by ?? null,
          r.created_at,
          r.updated_at
        );
      }
    });
    tx();
  } catch {
    /* table may be empty / missing cols */
  }

  // Legacy org chat → convert to DM between first shop staff and supplier user if possible
  try {
    const threads = local.prepare(`SELECT id, supplier_id, updated_at FROM chat_threads`).all() as {
      id: number;
      supplier_id: number;
      updated_at: string;
    }[];
    for (const t of threads) {
      const shopUser = local
        .prepare(
          `SELECT id FROM users WHERE role IN ('admin','shop','cashier') AND active = 1 ORDER BY id LIMIT 1`
        )
        .get() as { id: number } | undefined;
      const supplierUser = local
        .prepare(
          `SELECT id FROM users WHERE role = 'supplier' AND supplier_id = ? AND active = 1 ORDER BY id LIMIT 1`
        )
        .get(t.supplier_id) as { id: number } | undefined;
      if (!shopUser || !supplierUser) continue;

      const info = svc
        .prepare(`INSERT INTO chat_threads (updated_at) VALUES (?)`)
        .run(t.updated_at);
      const newId = Number(info.lastInsertRowid);
      svc.prepare(`INSERT INTO chat_participants (thread_id, user_id) VALUES (?, ?)`).run(newId, shopUser.id);
      svc.prepare(`INSERT INTO chat_participants (thread_id, user_id) VALUES (?, ?)`).run(
        newId,
        supplierUser.id
      );

      const msgs = local
        .prepare(
          `SELECT sender_role, sender_user_id, body, via, created_at, read_at FROM chat_messages WHERE thread_id = ? ORDER BY id`
        )
        .all(t.id) as Array<{
        sender_role: string;
        sender_user_id: number | null;
        body: string;
        via: string;
        created_at: string;
        read_at: string | null;
      }>;
      const insMsg = svc.prepare(
        `INSERT INTO chat_messages (thread_id, sender_role, sender_user_id, body, via, created_at, read_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const m of msgs) {
        insMsg.run(
          newId,
          m.sender_role,
          m.sender_user_id,
          m.body,
          m.via || 'app',
          m.created_at,
          m.read_at
        );
      }
    }
  } catch {
    /* ignore */
  }

  svc.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('migrated_shared_v1', '1')`).run();
}

function recoverFailedUserMigration() {
  const database = getCatalogDb();
  const tables = (
    database.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[]
  ).map((t) => t.name);

  if (tables.includes('users_mig') && !tables.includes('users')) {
    database.exec(`ALTER TABLE users_mig RENAME TO users`);
  } else {
    database.exec(`DROP TABLE IF EXISTS users_mig`);
  }
}

function migrateUsersSchema() {
  const database = getCatalogDb();
  database.exec(`DROP TABLE IF EXISTS users_mig`);

  const cols = database.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  if (!cols.length) return;

  const hasSupplierId = cols.some((c) => c.name === 'supplier_id');
  const sqlRow = database
    .prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='users'`)
    .get() as { sql?: string } | undefined;
  const sql = sqlRow?.sql || '';
  const hasNewRoles = sql.includes("'shop'") || sql.includes('"shop"');

  if (hasSupplierId && hasNewRoles) {
    database.prepare(`UPDATE users SET role = 'shop' WHERE role = 'cashier'`).run();
    return;
  }

  database.pragma('foreign_keys = OFF');
  try {
    database.exec(`
      CREATE TABLE users_mig (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'shop', 'supplier', 'delivery', 'cashier')),
        supplier_id INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
      );
      INSERT INTO users_mig (id, username, password_hash, full_name, role, supplier_id, active, must_change_password, created_at)
      SELECT id, username, password_hash, full_name,
             CASE WHEN role = 'cashier' THEN 'shop' ELSE role END,
             ${hasSupplierId ? 'supplier_id' : 'NULL'},
             active, must_change_password, created_at
      FROM users;
      DROP TABLE users;
      ALTER TABLE users_mig RENAME TO users;
    `);
  } finally {
    database.pragma('foreign_keys = ON');
  }
}

function ensurePlatformSchema(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS platform_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      price_monthly REAL NOT NULL DEFAULT 0,
      price_yearly REAL NOT NULL DEFAULT 0,
      max_devices INTEGER NOT NULL DEFAULT 1,
      features TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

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
      plan_id INTEGER REFERENCES platform_plans(id),
      subscribed_until TEXT,
      credit_balance REAL NOT NULL DEFAULT 0,
      login_username TEXT,
      login_user_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS platform_recharges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES platform_stores(id),
      amount REAL NOT NULL,
      method TEXT NOT NULL DEFAULT 'upi',
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS platform_billing (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES platform_stores(id),
      invoice_no TEXT NOT NULL UNIQUE,
      amount REAL NOT NULL,
      period_label TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'paid',
      paid_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      recharge_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
}

function seedDefaults() {
  const database = getCatalogDb();
  ensurePlatformSchema(database);

  const upsertUser = database.prepare(
    `INSERT INTO users (username, password_hash, full_name, role, must_change_password)
     SELECT ?, ?, ?, ?, 1
     WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = ?)`
  );

  const seedUser = (
    username: string,
    password: string,
    fullName: string,
    role: string
  ) => {
    try {
      upsertUser.run(username, hashPassword(password), fullName, role, username);
    } catch (err) {
      console.error(`[seed] failed to seed user ${username}:`, err);
    }
  };

  // Only the application owner is seeded. Shop staff are created by the owner (or on mobile).
  seedUser('owner', 'owner123', 'Platform Owner', 'platform_owner');

  const upsertPlan = database.prepare(
    `INSERT INTO platform_plans (code, name, price_monthly, price_yearly, max_devices, features)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM platform_plans WHERE code = ?)`
  );
  upsertPlan.run(
    'starter',
    'Starter',
    499,
    4990,
    1,
    'POS, stock, 1 device',
    'starter'
  );
  upsertPlan.run(
    'growth',
    'Growth',
    999,
    9990,
    3,
    'POS, stock, OCR, 3 devices, reports',
    'growth'
  );
  upsertPlan.run(
    'business',
    'Business',
    1999,
    19990,
    10,
    'All features, priority support, 10 devices',
    'business'
  );

  // Existing installs: force password change while still on well-known default passwords
  const forceChange = database.prepare(
    `UPDATE users SET must_change_password = 1 WHERE username = ? AND must_change_password = 0`
  );
  for (const [username, plain] of [['owner', 'owner123']] as const) {
    const row = database.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(username) as
      | { id: number; password_hash: string }
      | undefined;
    if (row && verifyPassword(plain, row.password_hash)) {
      forceChange.run(username);
    }
  }

  // Retire legacy demo seeds if they are still on well-known passwords
  for (const [username, plain] of [
    ['admin', 'admin123'],
    ['shop', 'shop123'],
    ['delivery', 'delivery123'],
  ] as const) {
    const row = database.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(username) as
      | { id: number; password_hash: string }
      | undefined;
    if (row && verifyPassword(plain, row.password_hash)) {
      database.prepare(`UPDATE users SET active = 0 WHERE id = ?`).run(row.id);
    }
  }

  const upsert = database.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING'
  );
  const defaults: Record<string, string> = {
    shop_name: 'PharmaCounter',
    shop_address: '123 Health Street',
    shop_phone: '9876543210',
    shop_gstin: '',
    shop_whatsapp: '9876543210',
    tax_percent: '12',
    invoice_prefix: 'INV',
    credit_prefix: 'CN',
    purchase_prefix: 'PUR',
    po_prefix: 'PO',
    supplier_return_prefix: 'SR',
    currency: 'INR',
    expiry_alert_days: '30',
    return_quarantine: '0',
    ocr_api_base_url: 'https://api.openai.com/v1',
    ocr_api_key: '',
    ocr_model: 'gpt-4o-mini',
    sync_api_token: '',
    sync_device_secret: '',
  };
  const tx = database.transaction(() => {
    for (const [k, v] of Object.entries(defaults)) upsert.run(k, v);
  });
  tx();
}
