import { ipcMain, BrowserWindow, dialog, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  activateStoreDatabase,
  clearStoreDatabase,
  getCatalogDb,
  getDb,
  getServiceDb,
  resolveStoreIdForUser,
  syncUsersToService,
} from './db';
import { CENTRAL_API_URL, PLATFORM_OWNER_KEY } from './central';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  isEncryptedSecret,
  maskSecret,
  prepareSecretForStorage,
  verifyPassword,
} from './crypto';

const SECRET_SETTING_KEYS = new Set(['ocr_api_key']);

function queueUserSync(userId: number | bigint) {
  try {
    const row = getCatalogDb()
      .prepare(
        `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
         FROM users WHERE id = ?`
      )
      .get(userId) as Parameters<typeof enqueueUserRecord>[0] | undefined;
    if (row) enqueueUserRecord(row);
  } catch {
    /* sync optional */
  }
}

function migratePlaintextSecrets() {
  const db = getDb();
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  SECRET_SETTING_KEYS.forEach((key) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (row?.value && !isEncryptedSecret(row.value)) {
      upsert.run(key, encryptSecret(row.value));
    }
  });
}
import { enqueueUserRecord } from './syncDirectory';
import {
  enqueueSyncOperation,
  getLocalTenant,
  joinMedicalShop,
  registerMedicalShop,
  getRuntimeStatus,
  listFeatureFlags,
  listPendingOutbox,
  pullFromCloud,
  pushOutboxToCloud,
  runOnlineSyncCycle,
  tickConnectivity,
  updateCloudSettings,
} from './cloud';
import {
  setSession,
  getSession,
  requireAuth,
  requireAuthAllowPasswordChange,
  requireAdmin,
  requirePlatformOwner,
  requireShopStaff,
  requireDelivery,
  requireDeviceSettings,
  requirePurchaseAccess,
  requireAccountant,
  normalizeRole,
  checkLoginBackoff,
  getLoginAttemptInfo,
  recordLoginFailure,
  clearLoginFailures,
} from './session';
import {
  addBilling,
  addRecharge,
  createStore,
  getStore,
  listBilling,
  listPlans,
  listRecharges,
  listStores,
  platformSummary,
  provisionStoreLogin,
  resetStoreLoginPassword,
  updateStore,
  upsertPlan,
} from './platform';
import {
  assertInvoiceScanPath,
  extractInvoiceFromImage,
  getInvoiceScansDir,
  parseInvoiceOcrExtract,
  type InvoiceOcrExtract,
  type InvoiceOcrLine,
} from './invoiceOcr';
import { randomUUID } from 'node:crypto';

type Dict = Record<string, unknown>;

function today() {
  return new Date().toISOString().slice(0, 10);
}

function getSetting(key: string, fallback = '') {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? fallback;
}

function nextInvoiceNo(prefixKey: string, table: string, column: string) {
  const prefix = getSetting(prefixKey, 'INV');
  const datePart = today().replace(/-/g, '');
  const like = `${prefix}-${datePart}-%`;
  const row = getDb()
    .prepare(`SELECT ${column} as no FROM ${table} WHERE ${column} LIKE ? ORDER BY id DESC LIMIT 1`)
    .get(like) as { no: string } | undefined;
  let seq = 1;
  if (row?.no) {
    const parts = row.no.split('-');
    seq = (parseInt(parts[parts.length - 1], 10) || 0) + 1;
  }
  return `${prefix}-${datePart}-${String(seq).padStart(4, '0')}`;
}

function medicineStock(medicineId: number) {
  const row = getDb()
    .prepare('SELECT COALESCE(SUM(qty),0) as stock FROM batches WHERE medicine_id = ?')
    .get(medicineId) as { stock: number };
  return row.stock;
}

function writeAudit(action: string, entity?: string, entityId?: number | null, detail?: string) {
  try {
    const user = getSession();
    getDb()
      .prepare(
        `INSERT INTO audit_events (actor_id, actor_username, action, entity, entity_id, detail)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        user?.id ?? null,
        user?.username ?? null,
        action,
        entity ?? null,
        entityId ?? null,
        detail ?? null
      );
  } catch {
    /* audit must not break primary flow on older DBs */
  }
}

function writeStockLedger(input: {
  medicine_id: number;
  batch_id?: number | null;
  batch_no?: string | null;
  movement_type: string;
  qty_delta: number;
  qty_after?: number | null;
  source_type?: string | null;
  source_id?: number | null;
  reason?: string | null;
  actor_id?: number | null;
}) {
  getDb()
    .prepare(
      `INSERT INTO stock_ledger
       (medicine_id, batch_id, batch_no, movement_type, qty_delta, qty_after, source_type, source_id, reason, actor_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.medicine_id,
      input.batch_id ?? null,
      input.batch_no ?? null,
      input.movement_type,
      input.qty_delta,
      input.qty_after ?? null,
      input.source_type ?? null,
      input.source_id ?? null,
      input.reason ?? null,
      input.actor_id ?? null
    );
}

function isBatchSellable(batch: Dict) {
  const todayStr = today();
  const status = String(batch.status || 'ok');
  if (status === 'quarantined' || status === 'recalled') {
    return { ok: false as const, error: `Batch ${batch.batch_no} is ${status} and cannot be sold` };
  }
  if (String(batch.expiry_date) < todayStr) {
    return { ok: false as const, error: `Batch ${batch.batch_no} is expired (${batch.expiry_date})` };
  }
  return { ok: true as const };
}

export function registerIpcHandlers() {
  // ── Auth ──────────────────────────────────────────────
  ipcMain.handle('auth:login', (_e, payload: { username: string; password: string }) => {
    const username = String(payload?.username || '').trim();
    const backoff = checkLoginBackoff(username);
    if (backoff) {
      const info = getLoginAttemptInfo(username);
      return { ok: false, error: backoff, warning: info.warning, attempts: info.fails };
    }

    const user = getCatalogDb()
      .prepare('SELECT * FROM users WHERE username = ? AND active = 1')
      .get(username) as Dict | undefined;
    if (!user || !verifyPassword(String(payload?.password || ''), String(user.password_hash))) {
      if (username) recordLoginFailure(username);
      const info = getLoginAttemptInfo(username);
      return {
        ok: false,
        error: info.locked
          ? info.warning || 'Too many failed attempts'
          : 'Invalid username or password',
        warning: info.warning,
        attempts: info.fails,
      };
    }
    clearLoginFailures(username);
    const mustChange = Boolean(user.must_change_password);
    const role = normalizeRole(String(user.role));
    const storeId = resolveStoreIdForUser(Number(user.id));

    clearStoreDatabase();
    let storeName: string | null = null;
    let shopCode: string | null = null;
    if (storeId != null) {
      activateStoreDatabase(storeId);
      const store = getCatalogDb()
        .prepare(`SELECT name, shop_code FROM platform_stores WHERE id = ?`)
        .get(storeId) as { name?: string; shop_code?: string } | undefined;
      storeName = store?.name || null;
      shopCode = store?.shop_code || null;
    } else if (['admin', 'shop', 'pharmacist', 'inventory', 'accountant'].includes(role) && role !== 'platform_owner') {
      // Unlinked shop staff must not see another shop's data — keep hub business tables empty.
      clearStoreDatabase();
    }

    const session = {
      id: Number(user.id),
      username: String(user.username),
      role,
      full_name: String(user.full_name),
      supplier_id: user.supplier_id != null ? Number(user.supplier_id) : null,
      must_change_password: mustChange,
      store_id: storeId,
      store_name: storeName,
      shop_code: shopCode,
    };
    setSession({
      id: session.id,
      username: session.username,
      role: session.role,
      full_name: session.full_name,
      supplier_id: session.supplier_id,
      must_change_password: mustChange,
      store_id: storeId,
      store_name: storeName,
      shop_code: shopCode,
    });
    return { ok: true, user: session };
  });

  ipcMain.handle('auth:changePassword', (_e, payload: { current: string; next: string }) => {
    const session = requireAuthAllowPasswordChange();
    const next = String(payload?.next || '');
    if (next.length < 8) {
      return { ok: false, error: 'New password must be at least 8 characters' };
    }
    if (next === String(payload?.current || '')) {
      return { ok: false, error: 'New password must be different' };
    }
    const user = getCatalogDb().prepare('SELECT * FROM users WHERE id = ?').get(session.id) as Dict;
    if (!verifyPassword(String(payload?.current || ''), String(user.password_hash))) {
      return { ok: false, error: 'Current password is incorrect' };
    }
    getCatalogDb()
      .prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
      .run(hashPassword(next), session.id);
    queueUserSync(session.id);
    setSession({
      ...session,
      must_change_password: false,
    });
    return { ok: true };
  });

  // ── Settings ──────────────────────────────────────────
  ipcMain.handle('settings:getAll', () => {
    requireAuth();
    migratePlaintextSecrets();
    const rows = getDb().prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    return Object.fromEntries(
      rows.map((r) => [
        r.key,
        SECRET_SETTING_KEYS.has(r.key) ? maskSecret(r.value) : r.value,
      ])
    );
  });

  ipcMain.handle('settings:update', (_e, payload: Record<string, string>) => {
    requireAdmin();
    const upsert = getDb().prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    const getExisting = getDb().prepare('SELECT value FROM settings WHERE key = ?');
    const tx = getDb().transaction(() => {
      for (const [k, v] of Object.entries(payload)) {
        if (SECRET_SETTING_KEYS.has(k)) {
          const existing = getExisting.get(k) as { value: string } | undefined;
          const next = prepareSecretForStorage(String(v), existing?.value || '');
          if (next === null) continue; // unchanged mask — keep encrypted value
          upsert.run(k, next);
        } else {
          upsert.run(k, String(v));
        }
      }
    });
    tx();
    return { ok: true };
  });

  // ── Users ─────────────────────────────────────────────
  ipcMain.handle('users:list', () => {
    const session = requireAdmin();
    const storeId = session.store_id ?? null;
    if (storeId != null) {
      return getCatalogDb()
        .prepare(
          `SELECT u.id, u.username, u.full_name, u.role, u.active, u.must_change_password, u.supplier_id, u.created_at,
                  NULL as supplier_name
           FROM users u
           WHERE u.store_id = ?
           ORDER BY u.id`
        )
        .all(storeId);
    }
    return getCatalogDb()
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.role, u.active, u.must_change_password, u.supplier_id, u.created_at,
                NULL as supplier_name
         FROM users u
         ORDER BY u.id`
      )
      .all();
  });

  ipcMain.handle(
    'users:create',
    (
      _e,
      payload: {
        username: string;
        password: string;
        full_name: string;
        role: string;
        supplier_id?: number | null;
      }
    ) => {
      const session = requireAdmin();
      if (!payload.password || String(payload.password).length < 8) {
        return { ok: false, error: 'Password must be at least 8 characters' };
      }
      if (payload.role === 'platform_owner') {
        return { ok: false, error: 'Platform owner accounts cannot be created from shop Settings' };
      }
      if (payload.role === 'supplier' && !payload.supplier_id) {
        return { ok: false, error: 'Supplier users must be linked to a supplier' };
      }
      const role = payload.role === 'cashier' ? 'shop' : payload.role;
      const storeId = session.store_id ?? null;
      try {
        const info = getCatalogDb()
          .prepare(
            `INSERT INTO users (username, password_hash, full_name, role, supplier_id, must_change_password, store_id)
             VALUES (?, ?, ?, ?, ?, 1, ?)`
          )
          .run(
            payload.username,
            hashPassword(payload.password),
            payload.full_name,
            role,
            role === 'supplier' ? payload.supplier_id : null,
            storeId
          );
        syncUsersToService();
        queueUserSync(info.lastInsertRowid);
        return { ok: true, id: info.lastInsertRowid };
      } catch {
        return { ok: false, error: 'Username already exists' };
      }
    }
  );

  ipcMain.handle(
    'users:update',
    (
      _e,
      payload: {
        id: number;
        full_name: string;
        role: string;
        active: number;
        password?: string;
        supplier_id?: number | null;
      }
    ) => {
      requireAdmin();
      if (payload.role === 'platform_owner') {
        return { ok: false, error: 'Cannot assign platform owner from shop Settings' };
      }
      if (payload.role === 'supplier' && !payload.supplier_id) {
        return { ok: false, error: 'Supplier users must be linked to a supplier' };
      }
      const role = payload.role === 'cashier' ? 'shop' : payload.role;
      const supplierId = role === 'supplier' ? payload.supplier_id : null;
      if (payload.password) {
        getCatalogDb()
          .prepare(
            `UPDATE users SET full_name = ?, role = ?, active = ?, supplier_id = ?,
             password_hash = ?, must_change_password = 0 WHERE id = ?`
          )
          .run(
            payload.full_name,
            role,
            payload.active,
            supplierId,
            hashPassword(payload.password),
            payload.id
          );
      } else {
        getCatalogDb()
          .prepare(
            'UPDATE users SET full_name = ?, role = ?, active = ?, supplier_id = ? WHERE id = ?'
          )
          .run(payload.full_name, role, payload.active, supplierId, payload.id);
      }
      syncUsersToService();
      queueUserSync(payload.id);
      return { ok: true };
    }
  );

  // ── Medicines ─────────────────────────────────────────
  ipcMain.handle('medicines:list', (_e, query?: { search?: string }) => {
    requireShopStaff();
    const search = query?.search?.trim();
    let rows: Dict[];
    if (search) {
      rows = getDb()
        .prepare(
          `SELECT m.*, COALESCE((SELECT SUM(qty) FROM batches b WHERE b.medicine_id = m.id),0) as stock
           FROM medicines m
           WHERE m.active = 1 AND (m.name LIKE ? OR m.generic_name LIKE ? OR m.barcode LIKE ?)
           ORDER BY m.name`
        )
        .all(`%${search}%`, `%${search}%`, `%${search}%`) as Dict[];
    } else {
      rows = getDb()
        .prepare(
          `SELECT m.*, COALESCE((SELECT SUM(qty) FROM batches b WHERE b.medicine_id = m.id),0) as stock
           FROM medicines m WHERE m.active = 1 ORDER BY m.name`
        )
        .all() as Dict[];
    }
    return rows;
  });

  ipcMain.handle('medicines:get', (_e, id: number) => {
    requireShopStaff();
    const medicine = getDb().prepare('SELECT * FROM medicines WHERE id = ?').get(id);
    const batches = getDb()
      .prepare('SELECT * FROM batches WHERE medicine_id = ? ORDER BY expiry_date')
      .all(id);
    return { medicine, batches, stock: medicineStock(id) };
  });

  ipcMain.handle('medicines:create', (_e, payload: Dict) => {
    requirePurchaseAccess();
    const info = getDb()
      .prepare(
        `INSERT INTO medicines
         (name, generic_name, manufacturer, category, hsn, barcode, reorder_level, unit,
          strength, dosage_form, storage_temp, high_risk)
         VALUES (@name, @generic_name, @manufacturer, @category, @hsn, @barcode, @reorder_level, @unit,
          @strength, @dosage_form, @storage_temp, @high_risk)`
      )
      .run({
        name: payload.name,
        generic_name: payload.generic_name ?? null,
        manufacturer: payload.manufacturer ?? null,
        category: payload.category ?? null,
        hsn: payload.hsn ?? null,
        barcode: payload.barcode ?? null,
        reorder_level: Number(payload.reorder_level ?? 10),
        unit: payload.unit ?? 'strip',
        strength: payload.strength ?? null,
        dosage_form: payload.dosage_form ?? null,
        storage_temp: payload.storage_temp ?? null,
        high_risk: Number(payload.high_risk ?? 0) ? 1 : 0,
      });
    return { ok: true, id: info.lastInsertRowid };
  });

  ipcMain.handle('medicines:update', (_e, payload: Dict) => {
    requirePurchaseAccess();
    getDb()
      .prepare(
        `UPDATE medicines SET name=@name, generic_name=@generic_name, manufacturer=@manufacturer,
         category=@category, hsn=@hsn, barcode=@barcode, reorder_level=@reorder_level, unit=@unit,
         strength=@strength, dosage_form=@dosage_form, storage_temp=@storage_temp, high_risk=@high_risk
         WHERE id=@id`
      )
      .run({
        id: payload.id,
        name: payload.name,
        generic_name: payload.generic_name ?? null,
        manufacturer: payload.manufacturer ?? null,
        category: payload.category ?? null,
        hsn: payload.hsn ?? null,
        barcode: payload.barcode ?? null,
        reorder_level: Number(payload.reorder_level ?? 10),
        unit: payload.unit ?? 'strip',
        strength: payload.strength ?? null,
        dosage_form: payload.dosage_form ?? null,
        storage_temp: payload.storage_temp ?? null,
        high_risk: Number(payload.high_risk ?? 0) ? 1 : 0,
      });
    return { ok: true };
  });

  ipcMain.handle('medicines:deactivate', (_e, id: number) => {
    requirePurchaseAccess();
    getDb().prepare('UPDATE medicines SET active = 0 WHERE id = ?').run(id);
    return { ok: true };
  });

  ipcMain.handle(
    'batches:upsert',
    (
      _e,
      payload: {
        medicine_id: number;
        batch_no: string;
        expiry_date: string;
        mrp: number;
        purchase_price: number;
        qty: number;
      }
    ) => {
      requireAdmin();
      const existing = getDb()
        .prepare('SELECT id, qty FROM batches WHERE medicine_id = ? AND batch_no = ?')
        .get(payload.medicine_id, payload.batch_no) as { id: number; qty: number } | undefined;
      if (existing) {
        getDb()
          .prepare(
            `UPDATE batches SET expiry_date=?, mrp=?, purchase_price=?, qty=? WHERE id=?`
          )
          .run(payload.expiry_date, payload.mrp, payload.purchase_price, payload.qty, existing.id);
        return { ok: true, id: existing.id };
      }
      const info = getDb()
        .prepare(
          `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          payload.medicine_id,
          payload.batch_no,
          payload.expiry_date,
          payload.mrp,
          payload.purchase_price,
          payload.qty
        );
      return { ok: true, id: info.lastInsertRowid };
    }
  );

  ipcMain.handle(
    'batches:adjustQty',
    (
      _e,
      payload: { id: number; qty: number; reason?: string; status?: 'ok' | 'quarantined' | 'recalled' }
    ) => {
      const user = requireAdmin();
      const batch = getDb().prepare('SELECT * FROM batches WHERE id = ?').get(payload.id) as Dict | undefined;
      if (!batch) return { ok: false, error: 'Batch not found' };
      const oldQty = Number(batch.qty);
      const newQty = Number(payload.qty);
      if (newQty < 0) return { ok: false, error: 'Quantity cannot be negative' };
      if (!payload.reason?.trim() && newQty !== oldQty) {
        return { ok: false, error: 'Reason is required for stock adjustment' };
      }
      if (payload.status) {
        getDb()
          .prepare('UPDATE batches SET qty = ?, status = ? WHERE id = ?')
          .run(newQty, payload.status, payload.id);
      } else {
        getDb().prepare('UPDATE batches SET qty = ? WHERE id = ?').run(newQty, payload.id);
      }
      const delta = newQty - oldQty;
      if (delta !== 0) {
        writeStockLedger({
          medicine_id: Number(batch.medicine_id),
          batch_id: payload.id,
          batch_no: String(batch.batch_no),
          movement_type: 'adjustment',
          qty_delta: delta,
          qty_after: newQty,
          source_type: 'adjustment',
          source_id: payload.id,
          reason: payload.reason || null,
          actor_id: user.id,
        });
      }
      writeAudit(
        'batch.adjust',
        'batch',
        payload.id,
        `qty ${oldQty}→${newQty}${payload.status ? ` status=${payload.status}` : ''} ${payload.reason || ''}`
      );
      return { ok: true };
    }
  );

  ipcMain.handle('batches:setStatus', (_e, payload: { id: number; status: 'ok' | 'quarantined' | 'recalled' }) => {
    const user = requireAdmin();
    const batch = getDb().prepare('SELECT * FROM batches WHERE id = ?').get(payload.id) as Dict | undefined;
    if (!batch) return { ok: false, error: 'Batch not found' };
    getDb().prepare('UPDATE batches SET status = ? WHERE id = ?').run(payload.status, payload.id);
    writeAudit('batch.status', 'batch', payload.id, `${batch.batch_no} → ${payload.status}`);
    return { ok: true };
  });

  ipcMain.handle('stockLedger:list', (_e, query?: { medicine_id?: number; limit?: number }) => {
    requireAuth();
    const limit = Math.min(Number(query?.limit) || 100, 500);
    if (query?.medicine_id) {
      return getDb()
        .prepare(
          `SELECT l.*, m.name as medicine_name, u.full_name as actor_name
           FROM stock_ledger l
           LEFT JOIN medicines m ON m.id = l.medicine_id
           LEFT JOIN users u ON u.id = l.actor_id
           WHERE l.medicine_id = ?
           ORDER BY l.id DESC LIMIT ?`
        )
        .all(query.medicine_id, limit);
    }
    return getDb()
      .prepare(
        `SELECT l.*, m.name as medicine_name, u.full_name as actor_name
         FROM stock_ledger l
         LEFT JOIN medicines m ON m.id = l.medicine_id
         LEFT JOIN users u ON u.id = l.actor_id
         ORDER BY l.id DESC LIMIT ?`
      )
      .all(limit);
  });

  ipcMain.handle('audit:list', (_e, limit = 100) => {
    requireAdmin();
    return getDb()
      .prepare(`SELECT * FROM audit_events ORDER BY id DESC LIMIT ?`)
      .all(Math.min(Number(limit) || 100, 500));
  });

  ipcMain.handle(
    'medicines:importCsv',
    (
      _e,
      payload: {
        rows: Array<{
          name: string;
          generic_name?: string;
          manufacturer?: string;
          category?: string;
          hsn?: string;
          barcode?: string;
          reorder_level?: number;
          unit?: string;
        }>;
      }
    ) => {
      const user = requirePurchaseAccess();
      const rows = payload.rows || [];
      if (!rows.length) return { ok: false, error: 'No rows to import' };
      const db = getDb();
      let created = 0;
      let skipped = 0;
      const insert = db.prepare(
        `INSERT INTO medicines (name, generic_name, manufacturer, category, hsn, barcode, reorder_level, unit)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const findByBarcode = db.prepare(`SELECT id FROM medicines WHERE barcode = ? AND barcode != ''`);
      const findByName = db.prepare(`SELECT id FROM medicines WHERE lower(name) = lower(?)`);
      const tx = db.transaction(() => {
        for (const r of rows) {
          const name = String(r.name || '').trim();
          if (!name) {
            skipped++;
            continue;
          }
          const barcode = String(r.barcode || '').trim();
          if (barcode && findByBarcode.get(barcode)) {
            skipped++;
            continue;
          }
          if (findByName.get(name)) {
            skipped++;
            continue;
          }
          insert.run(
            name,
            r.generic_name || null,
            r.manufacturer || null,
            r.category || null,
            r.hsn || null,
            barcode || null,
            Number(r.reorder_level) || 10,
            r.unit || 'strip'
          );
          created++;
        }
      });
      tx();
      writeAudit('medicines.import', 'medicine', null, `created=${created} skipped=${skipped}`);
      return { ok: true, created, skipped, actor: user.username };
    }
  );

  // ── Suppliers ─────────────────────────────────────────
  ipcMain.handle('suppliers:list', (_e, query?: { search?: string }) => {
    requireAuth();
    const search = query?.search?.trim();
    if (search) {
      return getDb()
        .prepare(
          `SELECT * FROM suppliers WHERE active = 1 AND (name LIKE ? OR phone LIKE ?) ORDER BY name`
        )
        .all(`%${search}%`, `%${search}%`);
    }
    return getDb().prepare('SELECT * FROM suppliers WHERE active = 1 ORDER BY name').all();
  });

  ipcMain.handle('suppliers:create', (_e, payload: Dict) => {
    requireAdmin();
    const info = getDb()
      .prepare(
        `INSERT INTO suppliers (name, phone, email, address, gstin) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        payload.name,
        payload.phone ?? null,
        payload.email ?? null,
        payload.address ?? null,
        payload.gstin ?? null
      );
    getServiceDb()
      .prepare(
        `INSERT INTO parties (org_type, name, local_supplier_id, phone, active)
         VALUES ('supplier', ?, ?, ?, 1)`
      )
      .run(payload.name, info.lastInsertRowid, payload.phone ?? null);
    return { ok: true, id: info.lastInsertRowid };
  });

  ipcMain.handle('suppliers:update', (_e, payload: Dict) => {
    requireAdmin();
    getDb()
      .prepare(
        `UPDATE suppliers SET name=?, phone=?, email=?, address=?, gstin=? WHERE id=?`
      )
      .run(
        payload.name,
        payload.phone ?? null,
        payload.email ?? null,
        payload.address ?? null,
        payload.gstin ?? null,
        payload.id
      );
    return { ok: true };
  });

  ipcMain.handle('suppliers:deactivate', (_e, id: number) => {
    requireAdmin();
    getDb().prepare('UPDATE suppliers SET active = 0 WHERE id = ?').run(id);
    return { ok: true };
  });

  // ── Purchases ─────────────────────────────────────────
  ipcMain.handle('purchases:list', () => {
    requirePurchaseAccess();
    return getDb()
      .prepare(
        `SELECT p.*, s.name as supplier_name FROM purchases p
         JOIN suppliers s ON s.id = p.supplier_id
         ORDER BY p.id DESC LIMIT 200`
      )
      .all();
  });

  ipcMain.handle('purchases:get', (_e, id: number) => {
    requirePurchaseAccess();
    const purchase = getDb()
      .prepare(
        `SELECT p.*, s.name as supplier_name FROM purchases p
         JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`
      )
      .get(id);
    const items = getDb()
      .prepare(
        `SELECT pi.*, m.name as medicine_name FROM purchase_items pi
         JOIN medicines m ON m.id = pi.medicine_id WHERE pi.purchase_id = ?`
      )
      .all(id);
    return { purchase, items };
  });

  ipcMain.handle(
    'purchases:create',
    (
      _e,
      payload: {
        supplier_id: number;
        purchase_date: string;
        invoice_no?: string;
        tax_percent: number;
        discount?: number;
        paid: number;
        notes?: string;
        items: Array<{
          medicine_id: number;
          batch_no: string;
          expiry_date: string;
          qty: number;
          free_qty?: number;
          purchase_price: number;
          mrp: number;
        }>;
      }
    ) => {
      const user = requirePurchaseAccess();
      const db = getDb();
      const invoice_no =
        payload.invoice_no?.trim() || nextInvoiceNo('purchase_prefix', 'purchases', 'invoice_no');

      const result = db.transaction(() => {
        let subtotal = 0;
        for (const item of payload.items) {
          subtotal += item.qty * item.purchase_price;
        }
        const discount = Math.min(Math.max(0, Number(payload.discount ?? 0) || 0), subtotal);
        const taxable = subtotal - discount;
        const tax_amount = (taxable * (payload.tax_percent || 0)) / 100;
        const total = taxable + tax_amount;

        const info = db
          .prepare(
            `INSERT INTO purchases
             (invoice_no, supplier_id, purchase_date, subtotal, discount, tax_amount, total, paid, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            invoice_no,
            payload.supplier_id,
            payload.purchase_date,
            subtotal,
            discount,
            tax_amount,
            total,
            payload.paid,
            payload.notes ?? null,
            user.id
          );
        const purchaseId = Number(info.lastInsertRowid);

        const insertItem = db.prepare(
          `INSERT INTO purchase_items
           (purchase_id, medicine_id, batch_id, batch_no, expiry_date, qty, free_qty, purchase_price, mrp, tax_percent, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const item of payload.items) {
          const free_qty = Math.max(0, Number(item.free_qty) || 0);
          const stock_qty = item.qty + free_qty;
          let batch = db
            .prepare('SELECT id, qty FROM batches WHERE medicine_id = ? AND batch_no = ?')
            .get(item.medicine_id, item.batch_no) as { id: number; qty: number } | undefined;
          let batchId: number;
          if (batch) {
            db.prepare(
              `UPDATE batches SET qty = qty + ?, expiry_date = ?, mrp = ?, purchase_price = ?, supplier_id = ? WHERE id = ?`
            ).run(
              stock_qty,
              item.expiry_date,
              item.mrp,
              item.purchase_price,
              payload.supplier_id,
              batch.id
            );
            batchId = batch.id;
          } else {
            const b = db
              .prepare(
                `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty, supplier_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                item.medicine_id,
                item.batch_no,
                item.expiry_date,
                item.mrp,
                item.purchase_price,
                stock_qty,
                payload.supplier_id
              );
            batchId = Number(b.lastInsertRowid);
          }
          const line = item.qty * item.purchase_price;
          insertItem.run(
            purchaseId,
            item.medicine_id,
            batchId,
            item.batch_no,
            item.expiry_date,
            item.qty,
            free_qty,
            item.purchase_price,
            item.mrp,
            payload.tax_percent,
            line
          );
          const after = db.prepare('SELECT qty FROM batches WHERE id = ?').get(batchId) as { qty: number };
          writeStockLedger({
            medicine_id: item.medicine_id,
            batch_id: batchId,
            batch_no: item.batch_no,
            movement_type: 'purchase_receipt',
            qty_delta: stock_qty,
            qty_after: after.qty,
            source_type: 'purchase',
            source_id: purchaseId,
            actor_id: user.id,
          });
        }

        const due = total - payload.paid;
        if (due > 0) {
          db.prepare('UPDATE suppliers SET balance = balance + ? WHERE id = ?').run(
            due,
            payload.supplier_id
          );
        }
        return { id: purchaseId, invoice_no };
      })();

      return { ok: true, ...result };
    }
  );

  ipcMain.handle(
    'supplierPayments:create',
    (
      _e,
      payload: { supplier_id: number; amount: number; payment_date: string; method: string; notes?: string }
    ) => {
      const user = requireAdmin();
      const db = getDb();
      db.transaction(() => {
        db.prepare(
          `INSERT INTO supplier_payments (supplier_id, amount, payment_date, method, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          payload.supplier_id,
          payload.amount,
          payload.payment_date,
          payload.method,
          payload.notes ?? null,
          user.id
        );
        db.prepare('UPDATE suppliers SET balance = MAX(0, balance - ?) WHERE id = ?').run(
          payload.amount,
          payload.supplier_id
        );
      })();
      return { ok: true };
    }
  );

  ipcMain.handle('supplierPayments:list', (_e, supplierId?: number) => {
    requireAdmin();
    if (supplierId) {
      return getDb()
        .prepare(
          `SELECT sp.*, s.name as supplier_name FROM supplier_payments sp
           JOIN suppliers s ON s.id = sp.supplier_id WHERE sp.supplier_id = ? ORDER BY sp.id DESC`
        )
        .all(supplierId);
    }
    return getDb()
      .prepare(
        `SELECT sp.*, s.name as supplier_name FROM supplier_payments sp
         JOIN suppliers s ON s.id = sp.supplier_id ORDER BY sp.id DESC LIMIT 100`
      )
      .all();
  });

  // ── Customers ─────────────────────────────────────────
  ipcMain.handle('customers:list', (_e, query?: { search?: string }) => {
    requireShopStaff();
    const search = query?.search?.trim();
    if (search) {
      return getDb()
        .prepare(`SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? ORDER BY name`)
        .all(`%${search}%`, `%${search}%`);
    }
    return getDb().prepare('SELECT * FROM customers ORDER BY name').all();
  });

  /** DPDP erasure: anonymise personal fields; keep sale rows for tax/audit. */
  ipcMain.handle('privacy:anonymizeCustomer', (_e, id: number) => {
    const user = requireAdmin();
    const row = getDb().prepare('SELECT id FROM customers WHERE id = ?').get(id);
    if (!row) return { ok: false, error: 'Customer not found' };
    getDb()
      .prepare(
        `UPDATE customers SET name = ?, phone = NULL, email = NULL, address = NULL WHERE id = ?`
      )
      .run(`Erased customer #${id}`, id);
    writeAudit('privacy.anonymizeCustomer', 'customer', id, `by ${user.username}`);
    return { ok: true };
  });

  ipcMain.handle('privacy:exportCustomers', () => {
    const user = requireAdmin();
    const customers = getDb()
      .prepare(
        `SELECT id, name, phone, email, address, created_at, credit_limit, loyalty_points FROM customers ORDER BY id`
      )
      .all();
    writeAudit('privacy.exportCustomers', 'customers', null, `count=${customers.length} by ${user.username}`);
    return { exported_at: new Date().toISOString(), customers };
  });

  ipcMain.handle('customers:create', (_e, payload: Dict) => {
    requireShopStaff();
    const info = getDb()
      .prepare(`INSERT INTO customers (name, phone, email, address) VALUES (?, ?, ?, ?)`)
      .run(payload.name, payload.phone ?? null, payload.email ?? null, payload.address ?? null);
    return { ok: true, id: info.lastInsertRowid };
  });

  ipcMain.handle('customers:update', (_e, payload: Dict) => {
    requireShopStaff();
    getDb()
      .prepare(`UPDATE customers SET name=?, phone=?, email=?, address=? WHERE id=?`)
      .run(payload.name, payload.phone ?? null, payload.email ?? null, payload.address ?? null, payload.id);
    return { ok: true };
  });

  ipcMain.handle('customers:history', (_e, id: number) => {
    requireAuth();
    return getDb()
      .prepare(`SELECT * FROM sales WHERE customer_id = ? ORDER BY id DESC LIMIT 50`)
      .all(id);
  });

  // ── Sales / POS ───────────────────────────────────────
  ipcMain.handle('sales:searchStock', (_e, search: string) => {
    requireAuth();
    const q = `%${search.trim()}%`;
    const todayStr = today();
    // FEFO: earliest expiry first; hide expired and quarantined/recalled
    return getDb()
      .prepare(
        `SELECT b.id as batch_id, b.batch_no, b.expiry_date, b.mrp, b.purchase_price, b.qty,
                COALESCE(b.status, 'ok') as status,
                m.id as medicine_id, m.name, m.generic_name, m.unit, m.barcode
         FROM batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.qty > 0 AND m.active = 1
           AND COALESCE(b.status, 'ok') = 'ok'
           AND b.expiry_date >= ?
           AND (m.name LIKE ? OR m.generic_name LIKE ? OR m.barcode LIKE ? OR b.batch_no LIKE ?)
         ORDER BY m.name, b.expiry_date ASC
         LIMIT 40`
      )
      .all(todayStr, q, q, q, q);
  });

  ipcMain.handle(
    'sales:create',
    (
      _e,
      payload: {
        customer_id?: number | null;
        discount: number;
        tax_percent: number;
        paid: number;
        payment_method: string;
        payments?: Array<{ method: string; amount: number }>;
        items: Array<{ batch_id: number; medicine_id: number; qty: number; mrp: number; discount?: number }>;
      }
    ) => {
      const user = requireShopStaff();
      const db = getDb();
      const invoice_no = nextInvoiceNo('invoice_prefix', 'sales', 'invoice_no');
      const operationId = randomUUID();

      try {
        const result = db.transaction(() => {
          let subtotal = 0;
          const lineRows: Array<{
            batch_id: number;
            medicine_id: number;
            batch_no: string;
            qty: number;
            mrp: number;
            discount: number;
            tax_percent: number;
            line_total: number;
          }> = [];

          for (const item of payload.items) {
            const batch = db.prepare('SELECT * FROM batches WHERE id = ?').get(item.batch_id) as Dict | undefined;
            if (!batch) throw new Error('Batch not found');
            const sellable = isBatchSellable(batch);
            if (!sellable.ok) throw new Error(sellable.error);
            if (Number(batch.qty) < item.qty) throw new Error(`Insufficient stock for batch ${batch.batch_no}`);
            const disc = item.discount ?? 0;
            const line = item.qty * item.mrp - disc;
            subtotal += line;
            lineRows.push({
              batch_id: item.batch_id,
              medicine_id: item.medicine_id,
              batch_no: String(batch.batch_no),
              qty: item.qty,
              mrp: item.mrp,
              discount: disc,
              tax_percent: payload.tax_percent,
              line_total: line,
            });
          }

          const taxable = Math.max(0, subtotal - (payload.discount || 0));
          const tax_amount = (taxable * (payload.tax_percent || 0)) / 100;
          const total = taxable + tax_amount;

          const payments =
            payload.payments && payload.payments.length
              ? payload.payments.filter((p) => Number(p.amount) > 0)
              : [{ method: payload.payment_method || 'cash', amount: Number(payload.paid) || 0 }];
          const paidSum = payments.reduce((s, p) => s + Number(p.amount || 0), 0);

          const info = db
            .prepare(
              `INSERT INTO sales (invoice_no, customer_id, sale_date, subtotal, discount, tax_amount, total, paid, payment_method, status, created_by, operation_id, sync_status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, 'pending_sync')`
            )
            .run(
              invoice_no,
              payload.customer_id ?? null,
              today(),
              subtotal,
              payload.discount || 0,
              tax_amount,
              total,
              paidSum,
              payments.map((p) => p.method).join('+') || payload.payment_method,
              user.id,
              operationId
            );
          const saleId = Number(info.lastInsertRowid);
          const payIns = db.prepare(
            `INSERT INTO sale_payments (sale_id, method, amount) VALUES (?, ?, ?)`
          );
          for (const p of payments) {
            payIns.run(saleId, p.method || 'cash', Number(p.amount) || 0);
          }

          const insertItem = db.prepare(
            `INSERT INTO sale_items (sale_id, medicine_id, batch_id, batch_no, qty, mrp, discount, tax_percent, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const row of lineRows) {
            insertItem.run(
              saleId,
              row.medicine_id,
              row.batch_id,
              row.batch_no,
              row.qty,
              row.mrp,
              row.discount,
              row.tax_percent,
              row.line_total
            );
            db.prepare('UPDATE batches SET qty = qty - ? WHERE id = ?').run(row.qty, row.batch_id);
            const after = db.prepare('SELECT qty FROM batches WHERE id = ?').get(row.batch_id) as {
              qty: number;
            };
            writeStockLedger({
              medicine_id: row.medicine_id,
              batch_id: row.batch_id,
              batch_no: row.batch_no,
              movement_type: 'sale',
              qty_delta: -row.qty,
              qty_after: after.qty,
              source_type: 'sale',
              source_id: saleId,
              actor_id: user.id,
            });
          }

          return { id: saleId, invoice_no, total, tax_amount, subtotal, operationId };
        })();
        writeAudit('sale.create', 'sale', result.id, invoice_no);
        try {
          const snap = db
            .prepare(
              `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
               FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`
            )
            .get(result.id) as Dict;
          const snapItems = db
            .prepare(
              `SELECT si.batch_no, si.qty, si.mrp, si.discount, si.tax_percent, si.line_total,
                      m.name AS medicine_name
               FROM sale_items si JOIN medicines m ON m.id = si.medicine_id WHERE si.sale_id = ?`
            )
            .all(result.id);
          enqueueSyncOperation(
            'sale.create',
            {
              operationId: result.operationId,
              invoice_no: snap.invoice_no,
              sale_date: snap.sale_date,
              customer_name: snap.customer_name || null,
              customer_phone: snap.customer_phone || null,
              subtotal: snap.subtotal,
              discount: snap.discount,
              tax_amount: snap.tax_amount,
              total: snap.total,
              paid: snap.paid,
              payment_method: snap.payment_method,
              items: snapItems,
            },
            result.operationId
          );
          if (getRuntimeStatus().cloudReachable) {
            void runOnlineSyncCycle('sale_flush');
          }
        } catch {
          /* outbox optional until migrateSaasPrepExtensions runs */
        }
        return { ok: true, ...result };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Sale failed' };
      }
    }
  );

  ipcMain.handle('sales:list', (_e, query?: { from?: string; to?: string }) => {
    requireShopStaff();
    if (query?.from && query?.to) {
      return getDb()
        .prepare(
          `SELECT s.*, c.name as customer_name FROM sales s
           LEFT JOIN customers c ON c.id = s.customer_id
           WHERE s.sale_date BETWEEN ? AND ? ORDER BY s.id DESC`
        )
        .all(query.from, query.to);
    }
    return getDb()
      .prepare(
        `SELECT s.*, c.name as customer_name FROM sales s
         LEFT JOIN customers c ON c.id = s.customer_id
         ORDER BY s.id DESC LIMIT 200`
      )
      .all();
  });

  ipcMain.handle('sales:get', (_e, id: number) => {
    requireShopStaff();
    const sale = getDb()
      .prepare(
        `SELECT s.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address
         FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`
      )
      .get(id);
    const items = getDb()
      .prepare(
        `SELECT si.*, m.name as medicine_name FROM sale_items si
         JOIN medicines m ON m.id = si.medicine_id WHERE si.sale_id = ?`
      )
      .all(id);
    const settings = Object.fromEntries(
      (getDb().prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map(
        (r) => [r.key, r.value]
      )
    );
    return { sale, items, settings };
  });

  ipcMain.handle('sales:print', async (_e, saleId: number) => {
    requireAuth();
    const win = BrowserWindow.getFocusedWindow();
    if (!win) return { ok: false };
    // Renderer handles print layout; this triggers silent print dialog via webContents
    await win.webContents.print({ silent: false, printBackground: true });
    return { ok: true, saleId };
  });

  // ── Returns ───────────────────────────────────────────
  ipcMain.handle(
    'returns:create',
    (
      _e,
      payload: {
        sale_id: number;
        reason?: string;
        items: Array<{ sale_item_id: number; qty: number }>;
      }
    ) => {
      const user = requireAuth();
      const db = getDb();
      const credit_note_no = nextInvoiceNo('credit_prefix', 'sale_returns', 'credit_note_no');

      try {
        const result = db.transaction(() => {
          let total = 0;
          const prepared: Array<{
            sale_item_id: number;
            medicine_id: number;
            batch_id: number;
            qty: number;
            line_total: number;
          }> = [];

          for (const item of payload.items) {
            const si = db.prepare('SELECT * FROM sale_items WHERE id = ?').get(item.sale_item_id) as
              | Dict
              | undefined;
            if (!si || Number(si.sale_id) !== payload.sale_id) throw new Error('Invalid sale item');
            const already = db
              .prepare(
                `SELECT COALESCE(SUM(qty),0) as returned FROM sale_return_items sri
                 JOIN sale_returns sr ON sr.id = sri.return_id
                 WHERE sri.sale_item_id = ?`
              )
              .get(item.sale_item_id) as { returned: number };
            if (already.returned + item.qty > Number(si.qty)) {
              throw new Error('Return qty exceeds sold qty');
            }
            const unit = Number(si.line_total) / Number(si.qty);
            const line_total = unit * item.qty;
            total += line_total;
            prepared.push({
              sale_item_id: item.sale_item_id,
              medicine_id: Number(si.medicine_id),
              batch_id: Number(si.batch_id),
              qty: item.qty,
              line_total,
            });
          }

          const info = db
            .prepare(
              `INSERT INTO sale_returns (credit_note_no, sale_id, return_date, total, reason, created_by)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(credit_note_no, payload.sale_id, today(), total, payload.reason ?? null, user.id);
          const returnId = Number(info.lastInsertRowid);

          const insert = db.prepare(
            `INSERT INTO sale_return_items (return_id, sale_item_id, medicine_id, batch_id, qty, line_total)
             VALUES (?, ?, ?, ?, ?, ?)`
          );
          const quarantine = getSetting('return_quarantine', '0') === '1';
          for (const row of prepared) {
            insert.run(returnId, row.sale_item_id, row.medicine_id, row.batch_id, row.qty, row.line_total);
            if (quarantine) {
              db.prepare(`UPDATE batches SET qty = qty + ?, status = 'quarantined' WHERE id = ?`).run(
                row.qty,
                row.batch_id
              );
            } else {
              db.prepare('UPDATE batches SET qty = qty + ? WHERE id = ?').run(row.qty, row.batch_id);
            }
            const after = db.prepare('SELECT qty, batch_no FROM batches WHERE id = ?').get(row.batch_id) as {
              qty: number;
              batch_no: string;
            };
            writeStockLedger({
              medicine_id: row.medicine_id,
              batch_id: row.batch_id,
              batch_no: after.batch_no,
              movement_type: quarantine ? 'sale_return_quarantine' : 'sale_return',
              qty_delta: row.qty,
              qty_after: after.qty,
              source_type: 'sale_return',
              source_id: returnId,
              reason: payload.reason || null,
              actor_id: user.id,
            });
          }

          return { id: returnId, credit_note_no, total };
        })();
        return { ok: true, ...result };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Return failed' };
      }
    }
  );

  ipcMain.handle('returns:list', () => {
    requireAuth();
    return getDb()
      .prepare(
        `SELECT sr.*, s.invoice_no FROM sale_returns sr
         JOIN sales s ON s.id = sr.sale_id ORDER BY sr.id DESC LIMIT 100`
      )
      .all();
  });

  // ── Alerts & Dashboard ────────────────────────────────
  ipcMain.handle('dashboard:summary', () => {
    requireAuth();
    const db = getDb();
    const todaySales = db
      .prepare(`SELECT COALESCE(SUM(total),0) as total, COUNT(*) as count FROM sales WHERE sale_date = ?`)
      .get(today()) as { total: number; count: number };
    const lowStock = db
      .prepare(
        `SELECT COUNT(*) as c FROM (
           SELECT m.id FROM medicines m
           LEFT JOIN batches b ON b.medicine_id = m.id
           WHERE m.active = 1
           GROUP BY m.id, m.reorder_level
           HAVING COALESCE(SUM(b.qty),0) <= m.reorder_level
         )`
      )
      .get() as { c: number };
    const days = Number(getSetting('expiry_alert_days', '30'));
    const expiring = db
      .prepare(
        `SELECT COUNT(*) as c FROM batches
         WHERE qty > 0 AND expiry_date <= date('now', ?)`
      )
      .get(`+${days} days`) as { c: number };
    const monthSales = db
      .prepare(
        `SELECT COALESCE(SUM(total),0) as total FROM sales
         WHERE sale_date >= date('now','start of month')`
      )
      .get() as { total: number };
    const stockValue = db
      .prepare(`SELECT COALESCE(SUM(qty * purchase_price),0) as value FROM batches WHERE qty > 0`)
      .get() as { value: number };

    const expired = db
      .prepare(`SELECT COUNT(*) as c FROM batches WHERE qty > 0 AND expiry_date < date('now')`)
      .get() as { c: number };
    const totalSkus = db
      .prepare(
        `SELECT COUNT(*) as c FROM (
           SELECT m.id FROM medicines m
           LEFT JOIN batches b ON b.medicine_id = m.id
           WHERE m.active = 1
           GROUP BY m.id
           HAVING COALESCE(SUM(b.qty),0) > 0
         )`
      )
      .get() as { c: number };
    const healthy = Math.max(0, totalSkus.c - lowStock.c - expiring.c);

    return {
      todaySales,
      monthSales: monthSales.total,
      lowStockCount: lowStock.c,
      expiringCount: expiring.c,
      expiredCount: expired.c,
      inStockCount: healthy,
      totalSkuCount: totalSkus.c,
      stockValue: stockValue.value,
    };
  });

  ipcMain.handle('alerts:lowStock', () => {
    requireAuth();
    return getDb()
      .prepare(
        `SELECT m.id, m.name, m.unit, m.reorder_level, m.active,
                COALESCE(SUM(b.qty),0) as stock,
                CASE
                  WHEN m.reorder_level - COALESCE(SUM(b.qty),0) > 0
                  THEN m.reorder_level - COALESCE(SUM(b.qty),0)
                  ELSE 1
                END as suggest_qty,
                (
                  SELECT pi.purchase_price
                  FROM purchase_items pi
                  JOIN purchases p ON p.id = pi.purchase_id
                  WHERE pi.medicine_id = m.id
                  ORDER BY p.id DESC LIMIT 1
                ) as last_purchase_price,
                (
                  SELECT pi.mrp
                  FROM purchase_items pi
                  JOIN purchases p ON p.id = pi.purchase_id
                  WHERE pi.medicine_id = m.id
                  ORDER BY p.id DESC LIMIT 1
                ) as last_mrp,
                (
                  SELECT p.supplier_id
                  FROM purchase_items pi
                  JOIN purchases p ON p.id = pi.purchase_id
                  WHERE pi.medicine_id = m.id
                  ORDER BY p.id DESC LIMIT 1
                ) as last_supplier_id,
                (
                  SELECT s.name
                  FROM purchase_items pi
                  JOIN purchases p ON p.id = pi.purchase_id
                  JOIN suppliers s ON s.id = p.supplier_id
                  WHERE pi.medicine_id = m.id
                  ORDER BY p.id DESC LIMIT 1
                ) as last_supplier_name,
                (
                  SELECT s.phone
                  FROM purchase_items pi
                  JOIN purchases p ON p.id = pi.purchase_id
                  JOIN suppliers s ON s.id = p.supplier_id
                  WHERE pi.medicine_id = m.id
                  ORDER BY p.id DESC LIMIT 1
                ) as last_supplier_phone,
                (
                  SELECT s.email
                  FROM purchase_items pi
                  JOIN purchases p ON p.id = pi.purchase_id
                  JOIN suppliers s ON s.id = p.supplier_id
                  WHERE pi.medicine_id = m.id
                  ORDER BY p.id DESC LIMIT 1
                ) as last_supplier_email
         FROM medicines m
         LEFT JOIN batches b ON b.medicine_id = m.id
         WHERE m.active = 1
         GROUP BY m.id
         HAVING stock <= m.reorder_level
         ORDER BY stock ASC`
      )
      .all();
  });

  ipcMain.handle('alerts:expiry', () => {
    requireAuth();
    const days = Number(getSetting('expiry_alert_days', '30'));
    return getDb()
      .prepare(
        `SELECT b.*, m.name as medicine_name,
                CASE WHEN b.expiry_date < date('now') THEN 'expired' ELSE 'expiring' END as status
         FROM batches b JOIN medicines m ON m.id = b.medicine_id
         WHERE b.qty > 0 AND b.expiry_date <= date('now', ?)
         ORDER BY b.expiry_date`
      )
      .all(`+${days} days`);
  });

  // ── Reports ───────────────────────────────────────────
  ipcMain.handle('reports:salesTrend', (_e, days = 14) => {
    requireAccountant();
    return getDb()
      .prepare(
        `SELECT sale_date as date, SUM(total) as total, COUNT(*) as bills
         FROM sales
         WHERE sale_date >= date('now', ?)
         GROUP BY sale_date ORDER BY sale_date`
      )
      .all(`-${days} days`);
  });

  ipcMain.handle('reports:topMedicines', (_e, limit = 10) => {
    requireAccountant();
    return getDb()
      .prepare(
        `SELECT m.name, SUM(si.qty) as qty, SUM(si.line_total) as amount
         FROM sale_items si JOIN medicines m ON m.id = si.medicine_id
         JOIN sales s ON s.id = si.sale_id
         WHERE s.sale_date >= date('now', '-30 days')
         GROUP BY m.id ORDER BY amount DESC LIMIT ?`
      )
      .all(limit);
  });

  ipcMain.handle('reports:stockValuation', () => {
    requireAccountant();
    return getDb()
      .prepare(
        `SELECT m.name, m.category,
                COALESCE(SUM(b.qty),0) as stock,
                COALESCE(SUM(b.qty * b.purchase_price),0) as cost_value,
                COALESCE(SUM(b.qty * b.mrp),0) as mrp_value
         FROM medicines m LEFT JOIN batches b ON b.medicine_id = m.id
         WHERE m.active = 1
         GROUP BY m.id HAVING stock > 0
         ORDER BY m.name`
      )
      .all();
  });

  ipcMain.handle('reports:purchaseSummary', (_e, query?: { from?: string; to?: string }) => {
    requireAccountant();
    const from = query?.from ?? '2000-01-01';
    const to = query?.to ?? today();
    return getDb()
      .prepare(
        `SELECT p.purchase_date, p.invoice_no, s.name as supplier_name, p.total, p.paid
         FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
         WHERE p.purchase_date BETWEEN ? AND ?
         ORDER BY p.purchase_date DESC`
      )
      .all(from, to);
  });

  ipcMain.handle('reports:profitSummary', (_e, query?: { from?: string; to?: string }) => {
    requireAccountant();
    const from = query?.from ?? today().slice(0, 7) + '-01';
    const to = query?.to ?? today();
    const row = getDb()
      .prepare(
        `SELECT
           COALESCE(SUM(si.line_total),0) as revenue,
           COALESCE(SUM(si.qty * b.purchase_price),0) as cost
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id
         JOIN batches b ON b.id = si.batch_id
         WHERE s.sale_date BETWEEN ? AND ?`
      )
      .get(from, to) as { revenue: number; cost: number };
    return {
      revenue: row.revenue,
      cost: row.cost,
      profit: row.revenue - row.cost,
      from,
      to,
      note: 'Gross margin from batch purchase price vs sale line totals; not accounting profit.',
    };
  });

  ipcMain.handle('reports:expiryExposure', () => {
    requireAccountant();
    const days = Number(getSetting('expiry_alert_days', '30'));
    return getDb()
      .prepare(
        `SELECT m.name as medicine_name, b.batch_no, b.expiry_date, b.qty,
                COALESCE(b.status,'ok') as status,
                b.qty * b.purchase_price as cost_at_risk,
                b.qty * b.mrp as mrp_at_risk,
                CAST(julianday(b.expiry_date) - julianday('now','localtime') AS INTEGER) as days_left
         FROM batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.qty > 0 AND b.expiry_date <= date('now','localtime', ?)
         ORDER BY b.expiry_date ASC`
      )
      .all(`+${days} days`);
  });

  ipcMain.handle('reports:marginByMedicine', (_e, query?: { from?: string; to?: string }) => {
    requireAccountant();
    const from = query?.from ?? today().slice(0, 7) + '-01';
    const to = query?.to ?? today();
    return getDb()
      .prepare(
        `SELECT m.name,
                SUM(si.qty) as qty_sold,
                SUM(si.line_total) as revenue,
                SUM(si.qty * b.purchase_price) as cost,
                SUM(si.line_total) - SUM(si.qty * b.purchase_price) as margin
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id
         JOIN medicines m ON m.id = si.medicine_id
         JOIN batches b ON b.id = si.batch_id
         WHERE s.sale_date BETWEEN ? AND ?
         GROUP BY m.id
         ORDER BY margin DESC
         LIMIT 50`
      )
      .all(from, to);
  });

  // ── Chat (service DB — pairwise DMs) ─────────────────
  function normalizePhone(phone: string) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    return digits;
  }

  function ensureDm(userA: number, userB: number): number {
    if (userA === userB) throw new Error('Cannot chat with yourself');
    const svc = getServiceDb();
    const existing = svc
      .prepare(
        `SELECT p1.thread_id as id
         FROM chat_participants p1
         JOIN chat_participants p2 ON p2.thread_id = p1.thread_id
         WHERE p1.user_id = ? AND p2.user_id = ?
         LIMIT 1`
      )
      .get(userA, userB) as { id: number } | undefined;
    if (existing) return existing.id;
    const info = svc.prepare(`INSERT INTO chat_threads (updated_at) VALUES (datetime('now','localtime'))`).run();
    const threadId = Number(info.lastInsertRowid);
    svc.prepare(`INSERT INTO chat_participants (thread_id, user_id) VALUES (?, ?)`).run(threadId, userA);
    svc.prepare(`INSERT INTO chat_participants (thread_id, user_id) VALUES (?, ?)`).run(threadId, userB);
    return threadId;
  }

  function assertThreadParticipant(threadId: number, userId: number) {
    const row = getServiceDb()
      .prepare(`SELECT 1 as ok FROM chat_participants WHERE thread_id = ? AND user_id = ?`)
      .get(threadId, userId);
    if (!row) throw new Error('Access denied');
  }

  ipcMain.handle('chat:listPeers', () => {
    const user = requireAuth();
    syncUsersToService();
    // Shop/admin primarily chat with suppliers; suppliers chat with shop staff
    if (user.role === 'supplier') {
      return getServiceDb()
        .prepare(
          `SELECT id, username, full_name, role, supplier_id
           FROM users WHERE active = 1 AND id != ? AND role IN ('admin', 'shop')
           ORDER BY role, full_name`
        )
        .all(user.id);
    }
    return getServiceDb()
      .prepare(
        `SELECT id, username, full_name, role, supplier_id
         FROM users WHERE active = 1 AND id != ?
         ORDER BY CASE role WHEN 'supplier' THEN 0 WHEN 'delivery' THEN 1 ELSE 2 END, full_name`
      )
      .all(user.id);
  });

  ipcMain.handle('chat:listThreads', () => {
    const user = requireAuth();
    syncUsersToService();
    const svc = getServiceDb();
    return svc
      .prepare(
        `SELECT t.id, t.updated_at,
                peer.id as peer_user_id,
                peer.full_name as peer_name,
                peer.role as peer_role,
                peer.username as peer_username,
                (SELECT body FROM chat_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) as last_message,
                (SELECT COUNT(*) FROM chat_messages m
                  WHERE m.thread_id = t.id AND m.read_at IS NULL
                    AND (m.sender_user_id IS NULL OR m.sender_user_id != ?)) as unread
         FROM chat_threads t
         JOIN chat_participants me ON me.thread_id = t.id AND me.user_id = ?
         JOIN chat_participants other ON other.thread_id = t.id AND other.user_id != ?
         JOIN users peer ON peer.id = other.user_id
         ORDER BY t.updated_at DESC`
      )
      .all(user.id, user.id, user.id);
  });

  ipcMain.handle('chat:openDm', (_e, peerUserId: number) => {
    const user = requireAuth();
    syncUsersToService();
    const peer = getServiceDb().prepare(`SELECT id FROM users WHERE id = ? AND active = 1`).get(peerUserId);
    if (!peer) throw new Error('User not found');
    const threadId = ensureDm(user.id, peerUserId);
    return { threadId, peerUserId };
  });

  /** @deprecated — prefer chat:openDm; kept for older UI links */
  ipcMain.handle('chat:openThread', (_e, peerOrSupplierId: number) => {
    const user = requireAuth();
    syncUsersToService();
    // If supplier role opening "their" org thread, open DM with first shop staff
    if (user.role === 'supplier') {
      const shop = getServiceDb()
        .prepare(
          `SELECT id FROM users WHERE role IN ('admin','shop') AND active = 1 ORDER BY id LIMIT 1`
        )
        .get() as { id: number } | undefined;
      if (!shop) throw new Error('No shop user to chat with');
      return { threadId: ensureDm(user.id, shop.id), peerUserId: shop.id };
    }
    // Shop/admin may pass a supplier_id (legacy) or peer user id — try supplier user first
    const supplierUser = getServiceDb()
      .prepare(
        `SELECT id FROM users WHERE role = 'supplier' AND supplier_id = ? AND active = 1 ORDER BY id LIMIT 1`
      )
      .get(peerOrSupplierId) as { id: number } | undefined;
    const peerId = supplierUser?.id || peerOrSupplierId;
    return { threadId: ensureDm(user.id, peerId), peerUserId: peerId };
  });

  ipcMain.handle('chat:getMessages', (_e, threadId: number) => {
    const user = requireAuth();
    assertThreadParticipant(threadId, user.id);
    const svc = getServiceDb();
    const peer = svc
      .prepare(
        `SELECT u.id as peer_user_id, u.full_name as peer_name, u.role as peer_role, u.phone as peer_phone, u.username
         FROM chat_participants p
         JOIN users u ON u.id = p.user_id
         WHERE p.thread_id = ? AND p.user_id != ?`
      )
      .get(threadId, user.id) as Dict | undefined;

    const messages = svc
      .prepare(
        `SELECT m.*, u.full_name as sender_name
         FROM chat_messages m
         LEFT JOIN users u ON u.id = m.sender_user_id
         WHERE m.thread_id = ?
         ORDER BY m.id ASC`
      )
      .all(threadId);

    svc
      .prepare(
        `UPDATE chat_messages SET read_at = datetime('now','localtime')
         WHERE thread_id = ? AND read_at IS NULL
           AND (sender_user_id IS NULL OR sender_user_id != ?)`
      )
      .run(threadId, user.id);

    return {
      thread: {
        id: threadId,
        peer_user_id: peer?.peer_user_id,
        peer_name: peer?.peer_name,
        peer_role: peer?.peer_role,
        peer_phone: peer?.peer_phone,
        // legacy aliases used by older UI
        supplier_name: peer?.peer_name,
        supplier_phone: peer?.peer_phone,
      },
      messages,
    };
  });

  ipcMain.handle(
    'chat:send',
    (_e, payload: { thread_id?: number; peer_user_id?: number; supplier_id?: number; body: string; via?: 'app' | 'whatsapp' }) => {
      const user = requireAuth();
      const body = payload.body?.trim();
      if (!body) return { ok: false, error: 'Message is required' };

      let threadId = payload.thread_id;
      if (!threadId && payload.peer_user_id) {
        threadId = ensureDm(user.id, payload.peer_user_id);
      }
      if (!threadId && payload.supplier_id) {
        const opened = (() => {
          const supplierUser = getServiceDb()
            .prepare(
              `SELECT id FROM users WHERE role = 'supplier' AND supplier_id = ? AND active = 1 ORDER BY id LIMIT 1`
            )
            .get(payload.supplier_id) as { id: number } | undefined;
          if (!supplierUser) return null;
          return ensureDm(user.id, supplierUser.id);
        })();
        threadId = opened || undefined;
      }
      if (!threadId) return { ok: false, error: 'Thread required' };

      assertThreadParticipant(threadId, user.id);
      const svc = getServiceDb();
      const via = payload.via || 'app';
      const info = svc
        .prepare(
          `INSERT INTO chat_messages (thread_id, sender_role, sender_user_id, body, via)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(threadId, user.role, user.id, body, via);
      svc
        .prepare(`UPDATE chat_threads SET updated_at = datetime('now','localtime') WHERE id = ?`)
        .run(threadId);

      // Always save locally; queue for cloud messaging when online
      try {
        const peer = svc
          .prepare(
            `SELECT u.id, u.phone FROM chat_participants p
             JOIN users u ON u.id = p.user_id
             WHERE p.thread_id = ? AND p.user_id != ? LIMIT 1`
          )
          .get(threadId, user.id) as { id?: number; phone?: string } | undefined;
        let phone = peer?.phone || '';
        if (!phone && peer?.id) {
          const localPeer = getDb()
            .prepare(`SELECT role, supplier_id FROM users WHERE id = ?`)
            .get(peer.id) as { role?: string; supplier_id?: number } | undefined;
          if (localPeer?.role === 'supplier' && localPeer.supplier_id) {
            phone =
              (
                getDb()
                  .prepare(`SELECT phone FROM suppliers WHERE id = ?`)
                  .get(localPeer.supplier_id) as { phone?: string } | undefined
              )?.phone || '';
          }
        }
        enqueueSyncOperation('chat.send', {
          localMessageId: Number(info.lastInsertRowid),
          threadId,
          senderUserId: user.id,
          body,
          via,
          phone: phone ? normalizePhone(phone) : undefined,
          channel: via === 'whatsapp' ? 'whatsapp' : 'whatsapp',
        });
        const runtime = getRuntimeStatus();
        if (runtime.cloudReachable) {
          void runOnlineSyncCycle('chat_flush');
        }
      } catch {
        /* outbox optional */
      }

      return { ok: true, id: info.lastInsertRowid, threadId, queuedForCloud: true };
    }
  );

  function resolveWhatsAppTarget(payload: {
    peer_user_id?: number;
    supplier_id?: number;
    body?: string;
  }) {
    const user = requireAuth();
    const body = payload.body?.trim() || '';
    let phone = '';

    if (payload.peer_user_id) {
      syncUsersToService();
      const peer = getServiceDb()
        .prepare(`SELECT phone FROM users WHERE id = ?`)
        .get(payload.peer_user_id) as { phone?: string } | undefined;
      phone = peer?.phone || '';
      if (!phone) {
        const u = getDb()
          .prepare(`SELECT role, supplier_id FROM users WHERE id = ?`)
          .get(payload.peer_user_id) as { role?: string; supplier_id?: number } | undefined;
        if (u?.role === 'supplier' && u.supplier_id) {
          const s = getDb()
            .prepare(`SELECT phone FROM suppliers WHERE id = ?`)
            .get(u.supplier_id) as { phone?: string } | undefined;
          phone = s?.phone || '';
        }
      }
    } else if (user.role === 'supplier') {
      phone = getSetting('shop_whatsapp') || getSetting('shop_phone');
    } else if (payload.supplier_id) {
      const s = getDb().prepare('SELECT phone FROM suppliers WHERE id = ?').get(payload.supplier_id) as
        | { phone?: string }
        | undefined;
      phone = s?.phone || '';
    }

    if (!phone) return { ok: false as const, error: 'Phone number missing for WhatsApp' };
    const digits = normalizePhone(phone);
    if (digits.length < 10) return { ok: false as const, error: 'Invalid phone number' };
    const url = `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
    return { ok: true as const, url, phone: digits };
  }

  ipcMain.handle('chat:whatsappUrl', (_e, payload: { peer_user_id?: number; supplier_id?: number; body: string }) => {
    return resolveWhatsAppTarget(payload);
  });

  /** Plan name: mark thread messages as read */
  ipcMain.handle('chat:markRead', (_e, threadId: number) => {
    const user = requireAuth();
    assertThreadParticipant(threadId, user.id);
    getServiceDb()
      .prepare(
        `UPDATE chat_messages SET read_at = datetime('now','localtime')
         WHERE thread_id = ? AND read_at IS NULL
           AND (sender_user_id IS NULL OR sender_user_id != ?)`
      )
      .run(threadId, user.id);
    return { ok: true };
  });

  /** Plan name: save message + open WhatsApp */
  ipcMain.handle(
    'chat:openWhatsApp',
    async (
      _e,
      payload: {
        thread_id?: number;
        peer_user_id?: number;
        supplier_id?: number;
        body: string;
      }
    ) => {
      const user = requireAuth();
      const body = payload.body?.trim();
      if (!body) return { ok: false, error: 'Message is required' };

      const wa = resolveWhatsAppTarget(payload);
      if (!wa.ok) return wa;

      let threadId = payload.thread_id;
      if (!threadId && payload.peer_user_id) {
        threadId = ensureDm(user.id, payload.peer_user_id);
      }
      if (!threadId && payload.supplier_id) {
        const supplierUser = getServiceDb()
          .prepare(
            `SELECT id FROM users WHERE role = 'supplier' AND supplier_id = ? AND active = 1 ORDER BY id LIMIT 1`
          )
          .get(payload.supplier_id) as { id: number } | undefined;
        if (supplierUser) threadId = ensureDm(user.id, supplierUser.id);
      }
      if (!threadId) return { ok: false, error: 'Thread required' };

      assertThreadParticipant(threadId, user.id);
      const svc = getServiceDb();
      svc
        .prepare(
          `INSERT INTO chat_messages (thread_id, sender_role, sender_user_id, body, via)
           VALUES (?, ?, ?, ?, 'whatsapp')`
        )
        .run(threadId, user.role, user.id, body);
      svc
        .prepare(`UPDATE chat_threads SET updated_at = datetime('now','localtime') WHERE id = ?`)
        .run(threadId);

      await shell.openExternal(wa.url);
      return { ok: true, url: wa.url, threadId };
    }
  );

  // ── Supplier portal ───────────────────────────────────
  ipcMain.handle('supplierPortal:summary', () => {
    const user = requireAuth();
    if (user.role !== 'supplier' || !user.supplier_id) throw new Error('Supplier access required');
    const db = getDb();
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(user.supplier_id);
    const purchases = db
      .prepare(
        `SELECT COUNT(*) as count, COALESCE(SUM(total),0) as total
         FROM purchases WHERE supplier_id = ?`
      )
      .get(user.supplier_id) as { count: number; total: number };
    const unread = getServiceDb()
      .prepare(
        `SELECT COUNT(*) as c FROM chat_messages m
         JOIN chat_participants p ON p.thread_id = m.thread_id AND p.user_id = ?
         WHERE m.read_at IS NULL AND (m.sender_user_id IS NULL OR m.sender_user_id != ?)`
      )
      .get(user.id, user.id) as { c: number };
    return { supplier, purchases, unread: unread.c };
  });

  ipcMain.handle('supplierPortal:purchases', () => {
    const user = requireAuth();
    if (user.role !== 'supplier' || !user.supplier_id) throw new Error('Supplier access required');
    return getDb()
      .prepare(`SELECT * FROM purchases WHERE supplier_id = ? ORDER BY id DESC LIMIT 100`)
      .all(user.supplier_id);
  });

  ipcMain.handle('supplierPortal:payments', () => {
    const user = requireAuth();
    if (user.role !== 'supplier' || !user.supplier_id) throw new Error('Supplier access required');
    return getDb()
      .prepare(`SELECT * FROM supplier_payments WHERE supplier_id = ? ORDER BY id DESC LIMIT 100`)
      .all(user.supplier_id);
  });

  // ── Supplier customers (service DB) ───────────────────
  ipcMain.handle('supplierCustomers:list', () => {
    const user = requireAuth();
    if (user.role !== 'supplier' || !user.supplier_id) throw new Error('Supplier access required');
    return getServiceDb()
      .prepare(
        `SELECT * FROM supplier_customers
         WHERE supplier_id = ? AND active = 1
         ORDER BY kind, name`
      )
      .all(user.supplier_id);
  });

  ipcMain.handle(
    'supplierCustomers:create',
    (
      _e,
      payload: {
        name: string;
        phone?: string;
        address?: string;
        kind: 'loose' | 'store';
        linked_shop_name?: string;
        notes?: string;
      }
    ) => {
      const user = requireAuth();
      if (user.role !== 'supplier' || !user.supplier_id) {
        return { ok: false, error: 'Supplier access required' };
      }
      if (!payload.name?.trim()) return { ok: false, error: 'Name is required' };
      if (!['loose', 'store'].includes(payload.kind)) return { ok: false, error: 'Invalid kind' };
      const info = getServiceDb()
        .prepare(
          `INSERT INTO supplier_customers (supplier_id, name, phone, address, kind, linked_shop_name, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          user.supplier_id,
          payload.name.trim(),
          payload.phone || null,
          payload.address || null,
          payload.kind,
          payload.linked_shop_name || null,
          payload.notes || null
        );
      return { ok: true, id: info.lastInsertRowid };
    }
  );

  ipcMain.handle(
    'supplierCustomers:update',
    (
      _e,
      payload: {
        id: number;
        name?: string;
        phone?: string;
        address?: string;
        kind?: 'loose' | 'store';
        linked_shop_name?: string;
        notes?: string;
        active?: number;
      }
    ) => {
      const user = requireAuth();
      if (user.role !== 'supplier' || !user.supplier_id) {
        return { ok: false, error: 'Supplier access required' };
      }
      const row = getServiceDb()
        .prepare(`SELECT * FROM supplier_customers WHERE id = ? AND supplier_id = ?`)
        .get(payload.id, user.supplier_id) as Dict | undefined;
      if (!row) return { ok: false, error: 'Not found' };
      getServiceDb()
        .prepare(
          `UPDATE supplier_customers SET
             name = COALESCE(?, name),
             phone = COALESCE(?, phone),
             address = COALESCE(?, address),
             kind = COALESCE(?, kind),
             linked_shop_name = COALESCE(?, linked_shop_name),
             notes = COALESCE(?, notes),
             active = COALESCE(?, active)
           WHERE id = ?`
        )
        .run(
          payload.name ?? null,
          payload.phone ?? null,
          payload.address ?? null,
          payload.kind ?? null,
          payload.linked_shop_name ?? null,
          payload.notes ?? null,
          payload.active ?? null,
          payload.id
        );
      return { ok: true };
    }
  );

  // ── Deliveries (service DB) ───────────────────────────
  ipcMain.handle('deliveries:list', (_e, filter?: { mine?: boolean }) => {
    const user = requireAuth();
    syncUsersToService();
    const svc = getServiceDb();
    if (user.role === 'delivery') {
      return svc
        .prepare(
          `SELECT d.*, u.full_name as rider_name
           FROM deliveries d
           LEFT JOIN users u ON u.id = d.assigned_to
           WHERE d.assigned_to = ? OR (d.assigned_to IS NULL AND d.status = 'pending')
           ORDER BY d.id DESC LIMIT 200`
        )
        .all(user.id);
    }
    if (user.role === 'supplier') {
      if (!user.supplier_id) return [];
      return svc
        .prepare(
          `SELECT d.*, u.full_name as rider_name FROM deliveries d
           LEFT JOIN users u ON u.id = d.assigned_to
           WHERE d.supplier_id = ? AND d.kind = 'supplier_store'
           ORDER BY d.id DESC LIMIT 200`
        )
        .all(user.supplier_id);
    }
    requireShopStaff();
    if (filter?.mine) {
      return svc
        .prepare(
          `SELECT d.*, u.full_name as rider_name FROM deliveries d
           LEFT JOIN users u ON u.id = d.assigned_to
           WHERE d.assigned_to = ? ORDER BY d.id DESC LIMIT 200`
        )
        .all(user.id);
    }
    return svc
      .prepare(
        `SELECT d.*, u.full_name as rider_name FROM deliveries d
         LEFT JOIN users u ON u.id = d.assigned_to
         WHERE d.kind = 'shop_retail' OR d.kind IS NULL
         ORDER BY d.id DESC LIMIT 200`
      )
      .all();
  });

  ipcMain.handle(
    'deliveries:create',
    (
      _e,
      payload: {
        kind?: 'shop_retail' | 'supplier_store';
        sale_id?: number | null;
        supplier_id?: number | null;
        customer_id?: number | null;
        customer_type?: 'retail' | 'store';
        customer_name: string;
        phone?: string;
        address: string;
        notes?: string;
        assigned_to?: number | null;
      }
    ) => {
      const user = requireAuth();
      if (!payload.customer_name?.trim() || !payload.address?.trim()) {
        return { ok: false, error: 'Customer name and address are required' };
      }

      let kind = payload.kind || 'shop_retail';
      let supplierId = payload.supplier_id ?? null;
      let customerType = payload.customer_type || 'retail';

      if (user.role === 'supplier') {
        if (!user.supplier_id) return { ok: false, error: 'Supplier not linked' };
        kind = 'supplier_store';
        supplierId = user.supplier_id;
        customerType = payload.customer_type || 'store';
      } else {
        requireShopStaff();
        kind = 'shop_retail';
        customerType = 'retail';
        supplierId = null;
      }

      syncUsersToService();
      const info = getServiceDb()
        .prepare(
          `INSERT INTO deliveries
           (kind, sale_id, supplier_id, customer_id, customer_type, customer_name, phone, address, status, assigned_to, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        )
        .run(
          kind,
          payload.sale_id || null,
          supplierId,
          payload.customer_id || null,
          customerType,
          payload.customer_name.trim(),
          payload.phone || null,
          payload.address.trim(),
          payload.assigned_to || null,
          payload.notes || null,
          user.id
        );
      enqueueSyncOperation('delivery.event', {
        deliveryId: Number(info.lastInsertRowid),
        customer_name: payload.customer_name.trim(),
        phone: payload.phone || null,
        address: payload.address.trim(),
        status: 'pending',
        kind,
      });
      return { ok: true, id: info.lastInsertRowid };
    }
  );

  ipcMain.handle(
    'deliveries:updateStatus',
    (
      _e,
      payload: {
        id: number;
        status: string;
        assigned_to?: number | null;
        proof_notes?: string | null;
        failure_reason?: string | null;
      }
    ) => {
      const user = requireAuth();
      const allowed = [
        'pending',
        'assigned',
        'accepted',
        'picked',
        'out',
        'delivered',
        'failed',
        'returned',
        'cancelled',
      ];
      if (!allowed.includes(payload.status)) return { ok: false, error: 'Invalid status' };
      if (payload.status === 'failed' && !payload.failure_reason?.trim()) {
        return { ok: false, error: 'Failure reason is required' };
      }

      const svc = getServiceDb();
      const row = svc.prepare('SELECT * FROM deliveries WHERE id = ?').get(payload.id) as Dict | undefined;
      if (!row) return { ok: false, error: 'Delivery not found' };

      if (user.role === 'delivery') {
        syncUsersToService();
        const assigned =
          row.assigned_to == null || row.assigned_to === '' ? null : Number(row.assigned_to);
        if (assigned != null && assigned !== user.id) {
          return { ok: false, error: 'Not your delivery' };
        }
        const riderOk = ['accepted', 'picked', 'out', 'delivered', 'failed', 'returned'];
        if (!riderOk.includes(payload.status)) {
          return { ok: false, error: 'Riders cannot set this status' };
        }
        // Accept maps to accepted then out for checkout UX; "out" still claims the job
        const nextStatus = payload.status === 'accepted' ? 'accepted' : payload.status;
        svc
          .prepare(
            `UPDATE deliveries SET status = ?, assigned_to = ?,
             proof_notes = COALESCE(?, proof_notes),
             failure_reason = COALESCE(?, failure_reason),
             updated_at = datetime('now','localtime') WHERE id = ?`
          )
          .run(
            nextStatus,
            user.id,
            payload.proof_notes ?? null,
            payload.failure_reason ?? null,
            payload.id
          );
        enqueueSyncOperation('delivery.event', {
          deliveryId: payload.id,
          customer_name: row.customer_name,
          phone: row.phone,
          address: row.address,
          status: nextStatus,
          kind: row.kind,
        });
        return { ok: true };
      }

      if (user.role === 'supplier') {
        if (Number(row.supplier_id) !== user.supplier_id) {
          return { ok: false, error: 'Not your delivery' };
        }
        svc
          .prepare(
            `UPDATE deliveries SET status = ?,
               assigned_to = COALESCE(?, assigned_to),
               proof_notes = COALESCE(?, proof_notes),
               failure_reason = COALESCE(?, failure_reason),
               updated_at = datetime('now','localtime') WHERE id = ?`
          )
          .run(
            payload.status,
            payload.assigned_to ?? null,
            payload.proof_notes ?? null,
            payload.failure_reason ?? null,
            payload.id
          );
        enqueueSyncOperation('delivery.event', {
          deliveryId: payload.id,
          customer_name: row.customer_name,
          phone: row.phone,
          address: row.address,
          status: payload.status,
          kind: row.kind,
        });
        return { ok: true };
      }

      requireShopStaff();
      const status = payload.assigned_to && payload.status === 'pending' ? 'assigned' : payload.status;
      enqueueSyncOperation('delivery.event', {
        deliveryId: payload.id,
        customer_name: row.customer_name,
        phone: row.phone,
        address: row.address,
        status,
        kind: row.kind,
      });
      svc
        .prepare(
          `UPDATE deliveries SET status = ?,
             assigned_to = COALESCE(?, assigned_to),
             proof_notes = COALESCE(?, proof_notes),
             failure_reason = COALESCE(?, failure_reason),
             updated_at = datetime('now','localtime') WHERE id = ?`
        )
        .run(
          status,
          payload.assigned_to ?? null,
          payload.proof_notes ?? null,
          payload.failure_reason ?? null,
          payload.id
        );
      return { ok: true };
    }
  );

  ipcMain.handle('deliveries:riders', () => {
    requireAuth();
    syncUsersToService();
    return getServiceDb()
      .prepare(
        `SELECT id, full_name, username FROM users WHERE role = 'delivery' AND active = 1 ORDER BY full_name`
      )
      .all();
  });

  ipcMain.handle('deliveryPortal:summary', () => {
    const user = requireAuth();
    if (user.role !== 'delivery') throw new Error('Delivery access required');
    const db = getServiceDb();
    const pending = db
      .prepare(
        `SELECT COUNT(*) as c FROM deliveries
         WHERE status IN ('pending','assigned','accepted')
           AND (assigned_to IS NULL OR assigned_to = ?)`
      )
      .get(user.id) as { c: number };
    const out = db
      .prepare(
        `SELECT COUNT(*) as c FROM deliveries
         WHERE status IN ('out','picked') AND assigned_to = ?`
      )
      .get(user.id) as { c: number };
    const deliveredToday = db
      .prepare(
        `SELECT COUNT(*) as c FROM deliveries
         WHERE status = 'delivered' AND assigned_to = ?
           AND date(updated_at) = date('now','localtime')`
      )
      .get(user.id) as { c: number };
    return { pending: pending.c, out: out.c, deliveredToday: deliveredToday.c };
  });

  // ── Parked carts ──────────────────────────────────────
  ipcMain.handle('parkedCarts:list', () => {
    const user = requireShopStaff();
    return getDb()
      .prepare(
        `SELECT id, label, created_at, created_by FROM parked_carts
         WHERE created_by = ? OR ? = 'admin'
         ORDER BY id DESC LIMIT 50`
      )
      .all(user.id, user.role);
  });

  ipcMain.handle('parkedCarts:save', (_e, payload: { label?: string; cart: unknown }) => {
    const user = requireShopStaff();
    const info = getDb()
      .prepare(`INSERT INTO parked_carts (label, payload, created_by) VALUES (?, ?, ?)`)
      .run(payload.label || `Park ${today()}`, JSON.stringify(payload.cart), user.id);
    writeAudit('cart.park', 'parked_cart', Number(info.lastInsertRowid));
    return { ok: true, id: info.lastInsertRowid };
  });

  ipcMain.handle('parkedCarts:get', (_e, id: number) => {
    requireShopStaff();
    const row = getDb().prepare(`SELECT * FROM parked_carts WHERE id = ?`).get(id) as
      | { id: number; label: string; payload: string }
      | undefined;
    if (!row) return { ok: false, error: 'Not found' };
    return { ok: true, id: row.id, label: row.label, cart: JSON.parse(row.payload) };
  });

  ipcMain.handle('parkedCarts:delete', (_e, id: number) => {
    requireShopStaff();
    getDb().prepare(`DELETE FROM parked_carts WHERE id = ?`).run(id);
    return { ok: true };
  });

  // ── Sale void ─────────────────────────────────────────
  ipcMain.handle('sales:void', (_e, payload: { id: number; reason: string }) => {
    const user = requireAdmin();
    if (!payload.reason?.trim()) return { ok: false, error: 'Void reason required' };
    const db = getDb();
    let invoiceNo = '';
    try {
      db.transaction(() => {
        const sale = db.prepare(`SELECT * FROM sales WHERE id = ?`).get(payload.id) as Dict | undefined;
        if (!sale) throw new Error('Sale not found');
        invoiceNo = String(sale.invoice_no || '');
        if (String(sale.status || 'posted') === 'voided') throw new Error('Already voided');
        const items = db
          .prepare(`SELECT * FROM sale_items WHERE sale_id = ?`)
          .all(payload.id) as Dict[];
        for (const item of items) {
          db.prepare(`UPDATE batches SET qty = qty + ? WHERE id = ?`).run(
            item.qty,
            item.batch_id
          );
          const after = db.prepare(`SELECT qty FROM batches WHERE id = ?`).get(item.batch_id) as {
            qty: number;
          };
          writeStockLedger({
            medicine_id: Number(item.medicine_id),
            batch_id: Number(item.batch_id),
            batch_no: String(item.batch_no),
            movement_type: 'sale_void',
            qty_delta: Number(item.qty),
            qty_after: after.qty,
            source_type: 'sale_void',
            source_id: payload.id,
            reason: payload.reason,
            actor_id: user.id,
          });
        }
        db.prepare(
          `UPDATE sales SET status='voided', void_reason=?, voided_at=datetime('now','localtime'), voided_by=?
           WHERE id=?`
        ).run(payload.reason.trim(), user.id, payload.id);
      })();
      writeAudit('sale.void', 'sale', payload.id, payload.reason);
      try {
        enqueueSyncOperation('sale.void', {
          invoice_no: invoiceNo,
          reason: payload.reason.trim(),
        });
      } catch {
        /* outbox optional */
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Void failed' };
    }
  });

  ipcMain.handle('users:resetPassword', (_e, payload: { id: number; password: string }) => {
    requireAdmin();
    if (!payload.password || payload.password.length < 8) {
      return { ok: false, error: 'Password must be at least 8 characters' };
    }
    getCatalogDb()
      .prepare(
        `UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?`
      )
      .run(hashPassword(payload.password), payload.id);
    writeAudit('user.resetPassword', 'user', payload.id);
    queueUserSync(payload.id);
    return { ok: true };
  });

  // ── Stocktake ─────────────────────────────────────────
  ipcMain.handle('stockCounts:list', () => {
    requirePurchaseAccess();
    return getDb()
      .prepare(`SELECT * FROM stock_counts ORDER BY id DESC LIMIT 50`)
      .all();
  });

  ipcMain.handle('stockCounts:create', (_e, payload: { notes?: string }) => {
    const user = requirePurchaseAccess();
    const info = getDb()
      .prepare(`INSERT INTO stock_counts (notes, created_by) VALUES (?, ?)`)
      .run(payload.notes || null, user.id);
    return { ok: true, id: info.lastInsertRowid };
  });

  ipcMain.handle('stockCounts:get', (_e, id: number) => {
    requirePurchaseAccess();
    const count = getDb().prepare(`SELECT * FROM stock_counts WHERE id = ?`).get(id);
    const lines = getDb()
      .prepare(
        `SELECT l.*, m.name as medicine_name FROM stock_count_lines l
         JOIN medicines m ON m.id = l.medicine_id WHERE l.count_id = ?`
      )
      .all(id);
    return { count, lines };
  });

  ipcMain.handle(
    'stockCounts:addLine',
    (
      _e,
      payload: { count_id: number; batch_id: number; counted_qty: number; reason?: string }
    ) => {
      requirePurchaseAccess();
      const batch = getDb().prepare(`SELECT * FROM batches WHERE id = ?`).get(payload.batch_id) as
        | Dict
        | undefined;
      if (!batch) return { ok: false, error: 'Batch not found' };
      const system = Number(batch.qty);
      const counted = Number(payload.counted_qty);
      getDb()
        .prepare(
          `INSERT INTO stock_count_lines
           (count_id, batch_id, medicine_id, batch_no, system_qty, counted_qty, variance, reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          payload.count_id,
          payload.batch_id,
          batch.medicine_id,
          batch.batch_no,
          system,
          counted,
          counted - system,
          payload.reason || null
        );
      return { ok: true };
    }
  );

  ipcMain.handle('stockCounts:post', (_e, id: number) => {
    const user = requirePurchaseAccess();
    const db = getDb();
    try {
      db.transaction(() => {
        const count = db.prepare(`SELECT * FROM stock_counts WHERE id = ?`).get(id) as Dict | undefined;
        if (!count || count.status !== 'draft') throw new Error('Count not draft');
        const lines = db
          .prepare(`SELECT * FROM stock_count_lines WHERE count_id = ?`)
          .all(id) as Dict[];
        for (const line of lines) {
          if (Number(line.variance) === 0) continue;
          db.prepare(`UPDATE batches SET qty = ? WHERE id = ?`).run(
            line.counted_qty,
            line.batch_id
          );
          writeStockLedger({
            medicine_id: Number(line.medicine_id),
            batch_id: Number(line.batch_id),
            batch_no: String(line.batch_no),
            movement_type: 'stocktake',
            qty_delta: Number(line.variance),
            qty_after: Number(line.counted_qty),
            source_type: 'stock_count',
            source_id: id,
            reason: String(line.reason || 'Cycle count'),
            actor_id: user.id,
          });
        }
        db.prepare(
          `UPDATE stock_counts SET status='posted', posted_by=?, posted_at=datetime('now','localtime') WHERE id=?`
        ).run(user.id, id);
      })();
      writeAudit('stockCount.post', 'stock_count', id);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Post failed' };
    }
  });

  // ── Purchase orders ───────────────────────────────────
  ipcMain.handle('purchaseOrders:list', () => {
    requirePurchaseAccess();
    return getDb()
      .prepare(
        `SELECT po.*, s.name as supplier_name FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id ORDER BY po.id DESC LIMIT 100`
      )
      .all();
  });

  ipcMain.handle(
    'purchaseOrders:create',
    (
      _e,
      payload: {
        supplier_id: number;
        expected_date?: string;
        notes?: string;
        items: Array<{ medicine_id: number; qty_ordered: number; purchase_price: number; mrp: number }>;
      }
    ) => {
      const user = requirePurchaseAccess();
      if (!payload.supplier_id || !payload.items?.length) {
        return { ok: false, error: 'Supplier and lines required' };
      }
      const po_no = nextInvoiceNo('po_prefix', 'purchase_orders', 'po_no');
      const db = getDb();
      const info = db
        .prepare(
          `INSERT INTO purchase_orders (po_no, supplier_id, status, expected_date, notes, created_by)
           VALUES (?, ?, 'ordered', ?, ?, ?)`
        )
        .run(
          po_no,
          payload.supplier_id,
          payload.expected_date || null,
          payload.notes || null,
          user.id
        );
      const poId = Number(info.lastInsertRowid);
      const ins = db.prepare(
        `INSERT INTO purchase_order_lines (po_id, medicine_id, qty_ordered, purchase_price, mrp)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const item of payload.items) {
        ins.run(
          poId,
          item.medicine_id,
          item.qty_ordered,
          item.purchase_price,
          item.mrp
        );
      }
      writeAudit('po.create', 'purchase_order', poId, po_no);
      return { ok: true, id: poId, po_no };
    }
  );

  ipcMain.handle('purchaseOrders:get', (_e, id: number) => {
    requirePurchaseAccess();
    const po = getDb()
      .prepare(
        `SELECT po.*, s.name as supplier_name FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ?`
      )
      .get(id);
    const lines = getDb()
      .prepare(
        `SELECT l.*, m.name as medicine_name FROM purchase_order_lines l
         JOIN medicines m ON m.id = l.medicine_id WHERE l.po_id = ?`
      )
      .all(id);
    return { po, lines };
  });

  ipcMain.handle(
    'purchaseOrders:receive',
    (
      _e,
      payload: {
        id: number;
        lines: Array<{
          line_id: number;
          qty_receive: number;
          batch_no: string;
          expiry_date: string;
        }>;
      }
    ) => {
      const user = requirePurchaseAccess();
      const db = getDb();
      try {
        const result = db.transaction(() => {
          const po = db.prepare(`SELECT * FROM purchase_orders WHERE id = ?`).get(payload.id) as
            | Dict
            | undefined;
          if (!po || ['cancelled', 'received'].includes(String(po.status))) {
            throw new Error('PO cannot be received');
          }
          const purchaseItems: Array<{
            medicine_id: number;
            batch_no: string;
            expiry_date: string;
            qty: number;
            purchase_price: number;
            mrp: number;
          }> = [];
          for (const recv of payload.lines) {
            if (recv.qty_receive <= 0) continue;
            const line = db
              .prepare(`SELECT * FROM purchase_order_lines WHERE id = ? AND po_id = ?`)
              .get(recv.line_id, payload.id) as Dict | undefined;
            if (!line) throw new Error('PO line missing');
            const remaining = Number(line.qty_ordered) - Number(line.qty_received);
            if (recv.qty_receive > remaining) throw new Error('Receive qty exceeds ordered');
            db.prepare(
              `UPDATE purchase_order_lines SET qty_received = qty_received + ? WHERE id = ?`
            ).run(recv.qty_receive, recv.line_id);
            purchaseItems.push({
              medicine_id: Number(line.medicine_id),
              batch_no: recv.batch_no,
              expiry_date: recv.expiry_date,
              qty: recv.qty_receive,
              purchase_price: Number(line.purchase_price),
              mrp: Number(line.mrp),
            });
          }
          if (!purchaseItems.length) throw new Error('Nothing to receive');

          // Post as purchase (reuse stock posting)
          const invoice_no = nextInvoiceNo('purchase_prefix', 'purchases', 'invoice_no');
          let subtotal = 0;
          for (const item of purchaseItems) subtotal += item.qty * item.purchase_price;
          const pInfo = db
            .prepare(
              `INSERT INTO purchases (invoice_no, supplier_id, purchase_date, subtotal, tax_amount, total, paid, notes, created_by)
               VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?)`
            )
            .run(
              invoice_no,
              po.supplier_id,
              today(),
              subtotal,
              subtotal,
              `Received from PO ${po.po_no}`,
              user.id
            );
          const purchaseId = Number(pInfo.lastInsertRowid);
          const insertItem = db.prepare(
            `INSERT INTO purchase_items
             (purchase_id, medicine_id, batch_id, batch_no, expiry_date, qty, purchase_price, mrp, tax_percent, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
          );
          for (const item of purchaseItems) {
            let batch = db
              .prepare(`SELECT id, qty FROM batches WHERE medicine_id = ? AND batch_no = ?`)
              .get(item.medicine_id, item.batch_no) as { id: number; qty: number } | undefined;
            let batchId: number;
            if (batch) {
              db.prepare(
                `UPDATE batches SET qty = qty + ?, expiry_date = ?, mrp = ?, purchase_price = ? WHERE id = ?`
              ).run(item.qty, item.expiry_date, item.mrp, item.purchase_price, batch.id);
              batchId = batch.id;
            } else {
              const b = db
                .prepare(
                  `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty)
                   VALUES (?, ?, ?, ?, ?, ?)`
                )
                .run(
                  item.medicine_id,
                  item.batch_no,
                  item.expiry_date,
                  item.mrp,
                  item.purchase_price,
                  item.qty
                );
              batchId = Number(b.lastInsertRowid);
            }
            insertItem.run(
              purchaseId,
              item.medicine_id,
              batchId,
              item.batch_no,
              item.expiry_date,
              item.qty,
              item.purchase_price,
              item.mrp,
              item.qty * item.purchase_price
            );
            const after = db.prepare(`SELECT qty FROM batches WHERE id = ?`).get(batchId) as {
              qty: number;
            };
            writeStockLedger({
              medicine_id: item.medicine_id,
              batch_id: batchId,
              batch_no: item.batch_no,
              movement_type: 'po_receipt',
              qty_delta: item.qty,
              qty_after: after.qty,
              source_type: 'purchase_order',
              source_id: payload.id,
              actor_id: user.id,
            });
          }
          db.prepare(`UPDATE suppliers SET balance = balance + ? WHERE id = ?`).run(
            subtotal,
            po.supplier_id
          );

          const open = db
            .prepare(
              `SELECT COUNT(*) as c FROM purchase_order_lines
               WHERE po_id = ? AND qty_received < qty_ordered`
            )
            .get(payload.id) as { c: number };
          db.prepare(
            `UPDATE purchase_orders SET status = ?, received_at = datetime('now','localtime') WHERE id = ?`
          ).run(open.c > 0 ? 'partial' : 'received', payload.id);

          return { purchaseId, invoice_no };
        })();
        writeAudit('po.receive', 'purchase_order', payload.id);
        return { ok: true, ...result };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Receive failed' };
      }
    }
  );

  // ── Supplier returns ──────────────────────────────────
  ipcMain.handle('supplierReturns:list', () => {
    requirePurchaseAccess();
    return getDb()
      .prepare(
        `SELECT sr.*, s.name as supplier_name FROM supplier_returns sr
         JOIN suppliers s ON s.id = sr.supplier_id ORDER BY sr.id DESC LIMIT 100`
      )
      .all();
  });

  ipcMain.handle(
    'supplierReturns:create',
    (
      _e,
      payload: {
        supplier_id: number;
        reason?: string;
        items: Array<{ batch_id: number; qty: number }>;
      }
    ) => {
      const user = requirePurchaseAccess();
      const db = getDb();
      const return_no = nextInvoiceNo('supplier_return_prefix', 'supplier_returns', 'return_no');
      try {
        const result = db.transaction(() => {
          let total = 0;
          const prepared: Array<{
            medicine_id: number;
            batch_id: number;
            batch_no: string;
            qty: number;
            purchase_price: number;
            line_total: number;
          }> = [];
          for (const item of payload.items) {
            const batch = db.prepare(`SELECT * FROM batches WHERE id = ?`).get(item.batch_id) as
              | Dict
              | undefined;
            if (!batch) throw new Error('Batch not found');
            if (Number(batch.qty) < item.qty) throw new Error('Insufficient batch qty');
            const line = item.qty * Number(batch.purchase_price);
            total += line;
            prepared.push({
              medicine_id: Number(batch.medicine_id),
              batch_id: Number(batch.id),
              batch_no: String(batch.batch_no),
              qty: item.qty,
              purchase_price: Number(batch.purchase_price),
              line_total: line,
            });
          }
          const info = db
            .prepare(
              `INSERT INTO supplier_returns (return_no, supplier_id, total, reason, created_by)
               VALUES (?, ?, ?, ?, ?)`
            )
            .run(return_no, payload.supplier_id, total, payload.reason || null, user.id);
          const returnId = Number(info.lastInsertRowid);
          const ins = db.prepare(
            `INSERT INTO supplier_return_lines
             (return_id, medicine_id, batch_id, batch_no, qty, purchase_price, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          );
          for (const row of prepared) {
            ins.run(
              returnId,
              row.medicine_id,
              row.batch_id,
              row.batch_no,
              row.qty,
              row.purchase_price,
              row.line_total
            );
            db.prepare(`UPDATE batches SET qty = qty - ? WHERE id = ?`).run(row.qty, row.batch_id);
            const after = db.prepare(`SELECT qty FROM batches WHERE id = ?`).get(row.batch_id) as {
              qty: number;
            };
            writeStockLedger({
              medicine_id: row.medicine_id,
              batch_id: row.batch_id,
              batch_no: row.batch_no,
              movement_type: 'supplier_return',
              qty_delta: -row.qty,
              qty_after: after.qty,
              source_type: 'supplier_return',
              source_id: returnId,
              reason: payload.reason || null,
              actor_id: user.id,
            });
          }
          db.prepare(`UPDATE suppliers SET balance = balance - ? WHERE id = ?`).run(
            total,
            payload.supplier_id
          );
          return { id: returnId, return_no, total };
        })();
        writeAudit('supplierReturn.create', 'supplier_return', result.id, return_no);
        return { ok: true, ...result };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Return failed' };
      }
    }
  );

  // ── Extra reports / exports ───────────────────────────
  ipcMain.handle('reports:payablesAging', () => {
    requireAccountant();
    return getDb()
      .prepare(
        `SELECT id, name, phone, balance,
           CASE
             WHEN balance <= 0 THEN 'clear'
             ELSE 'due'
           END as aging_bucket
         FROM suppliers WHERE active = 1 AND balance != 0
         ORDER BY balance DESC`
      )
      .all();
  });

  ipcMain.handle('reports:slowMoving', (_e, days = 60) => {
    requireAccountant();
    const d = Math.max(7, Number(days) || 60);
    return getDb()
      .prepare(
        `SELECT m.id, m.name, COALESCE(SUM(b.qty),0) as stock,
                COALESCE(SUM(b.qty * b.purchase_price),0) as cost_value,
                (
                  SELECT COALESCE(SUM(si.qty),0) FROM sale_items si
                  JOIN sales s ON s.id = si.sale_id
                  WHERE si.medicine_id = m.id
                    AND s.sale_date >= date('now','localtime', ?)
                    AND COALESCE(s.status,'posted') != 'voided'
                ) as sold_in_window
         FROM medicines m
         LEFT JOIN batches b ON b.medicine_id = m.id
         WHERE m.active = 1
         GROUP BY m.id
         HAVING stock > 0 AND sold_in_window = 0
         ORDER BY cost_value DESC
         LIMIT 100`
      )
      .all(`-${d} days`);
  });

  ipcMain.handle('reports:reorderSuggestions', () => {
    requireAccountant();
    return getDb()
      .prepare(
        `SELECT m.id, m.name, m.reorder_level, m.unit,
                COALESCE(SUM(b.qty),0) as stock,
                m.reorder_level - COALESCE(SUM(b.qty),0) as suggest_qty
         FROM medicines m
         LEFT JOIN batches b ON b.medicine_id = m.id AND COALESCE(b.status,'ok') = 'ok'
         WHERE m.active = 1
         GROUP BY m.id
         HAVING stock <= m.reorder_level
         ORDER BY suggest_qty DESC`
      )
      .all();
  });

  ipcMain.handle('reports:exportCsv', (_e, kind: string) => {
    requireAccountant();
    const db = getDb();
    let rows: Dict[] = [];
    let headers: string[] = [];
    if (kind === 'stock') {
      rows = db
        .prepare(
          `SELECT m.name, b.batch_no, b.expiry_date, b.qty, b.mrp, b.purchase_price, COALESCE(b.status,'ok') as status
           FROM batches b JOIN medicines m ON m.id = b.medicine_id WHERE b.qty > 0 ORDER BY m.name`
        )
        .all() as Dict[];
      headers = ['name', 'batch_no', 'expiry_date', 'qty', 'mrp', 'purchase_price', 'status'];
    } else if (kind === 'sales') {
      rows = db
        .prepare(
          `SELECT invoice_no, sale_date, total, paid, payment_method, COALESCE(status,'posted') as status
           FROM sales ORDER BY id DESC LIMIT 500`
        )
        .all() as Dict[];
      headers = ['invoice_no', 'sale_date', 'total', 'paid', 'payment_method', 'status'];
    } else if (kind === 'payables') {
      rows = db
        .prepare(`SELECT name, phone, balance FROM suppliers WHERE balance != 0 ORDER BY balance DESC`)
        .all() as Dict[];
      headers = ['name', 'phone', 'balance'];
    } else {
      return { ok: false, error: 'Unknown export kind' };
    }
    const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escape(r[h])).join(',')),
    ].join('\n');
    return { ok: true, csv, filename: `${kind}-${today()}.csv` };
  });

  ipcMain.handle(
    'suppliers:importCsv',
    (
      _e,
      payload: {
        rows: Array<{ name: string; phone?: string; email?: string; address?: string; gstin?: string }>;
      }
    ) => {
      requireAdmin();
      let created = 0;
      let skipped = 0;
      const db = getDb();
      const exists = db.prepare(`SELECT id FROM suppliers WHERE lower(name) = lower(?)`);
      const ins = db.prepare(
        `INSERT INTO suppliers (name, phone, email, address, gstin) VALUES (?, ?, ?, ?, ?)`
      );
      db.transaction(() => {
        for (const r of payload.rows || []) {
          const name = String(r.name || '').trim();
          if (!name || exists.get(name)) {
            skipped++;
            continue;
          }
          ins.run(name, r.phone || null, r.email || null, r.address || null, r.gstin || null);
          created++;
        }
      })();
      writeAudit('suppliers.import', 'supplier', null, `created=${created} skipped=${skipped}`);
      return { ok: true, created, skipped };
    }
  );

  // ── Cloud / SaaS — offline-first sync ─────────────────
  ipcMain.handle('cloud:getStatus', () => {
    requireAuth();
    const tenant = getLocalTenant();
    const pending = listPendingOutbox(200);
    return {
      tenant,
      pendingOutbox: pending.length,
      flags: listFeatureFlags(),
      runtime: getRuntimeStatus(),
    };
  });

  ipcMain.handle('cloud:getRuntime', () => {
    requireAuth();
    return getRuntimeStatus();
  });

  ipcMain.handle('cloud:tick', async () => {
    requireAuth();
    return tickConnectivity();
  });

  ipcMain.handle('cloud:syncNow', async () => {
    requireDeviceSettings();
    try {
      return await runOnlineSyncCycle('manual');
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Sync failed' };
    }
  });

  ipcMain.handle(
    'cloud:updateSettings',
    (
      _e,
      payload: { sync_enabled?: boolean; api_base_url?: string; cloud_organization_id?: string }
    ) => {
      requireDeviceSettings();
      const tenant = updateCloudSettings(payload);
      writeAudit('cloud.settings', 'local_tenant', 1, JSON.stringify(payload));
      return { ok: true, tenant, runtime: getRuntimeStatus() };
    }
  );

  ipcMain.handle('cloud:pushNow', async () => {
    requireDeviceSettings();
    try {
      return await runOnlineSyncCycle('manual_push');
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Push failed' };
    }
  });

  ipcMain.handle('cloud:pullNow', async () => {
    requireDeviceSettings();
    try {
      return await pullFromCloud();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Pull failed' };
    }
  });

  ipcMain.handle('cloud:listOutbox', () => {
    requireDeviceSettings();
    return listPendingOutbox(100);
  });

  // ── Invoice OCR scan → purchase ───────────────────────
  ipcMain.handle('invoiceScan:pickImage', async () => {
    requirePurchaseAccess();
    const win = BrowserWindow.getFocusedWindow();
    const result = await (win
      ? dialog.showOpenDialog(win, {
          title: 'Select invoice image',
          properties: ['openFile'],
          filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
        })
      : dialog.showOpenDialog({
          title: 'Select invoice image',
          properties: ['openFile'],
          filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
        }));
    if (result.canceled || !result.filePaths[0]) {
      return { ok: false as const, cancelled: true };
    }
    const src = result.filePaths[0];
    const ext = path.extname(src) || '.jpg';
    const dest = path.join(getInvoiceScansDir(), `${Date.now()}-${randomUUID()}${ext}`);
    fs.copyFileSync(src, dest);
    return { ok: true as const, image_path: dest, source: 'file' as const };
  });

  ipcMain.handle(
    'invoiceScan:extract',
    async (
      _e,
      payload: { image_path: string; source?: 'camera' | 'file' | 'share' }
    ) => {
      const user = requirePurchaseAccess();
      let safePath: string;
      try {
        safePath = assertInvoiceScanPath(String(payload?.image_path || ''));
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : 'Invalid image path',
        };
      }
      try {
        const { extract, rawText, skipped } = await extractInvoiceFromImage(safePath, {
          ocr_api_base_url: getSetting('ocr_api_base_url', 'https://api.openai.com/v1'),
          ocr_api_key: decryptSecret(getSetting('ocr_api_key', '')),
          ocr_model: getSetting('ocr_model', 'gpt-4o-mini'),
        });
        const info = getDb()
          .prepare(
            `INSERT INTO invoice_scans
             (image_path, source, raw_ocr_text, extracted_json, status, created_by)
             VALUES (?, ?, ?, ?, 'draft', ?)`
          )
          .run(
            safePath,
            payload.source || 'file',
            rawText || null,
            JSON.stringify(extract),
            user.id
          );
        return {
          ok: true as const,
          id: Number(info.lastInsertRowid),
          extract,
          skipped,
          image_path: payload.image_path,
        };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : 'OCR failed',
        };
      }
    }
  );

  ipcMain.handle('invoiceScan:list', () => {
    requirePurchaseAccess();
    return getDb()
      .prepare(
        `SELECT id, image_path, source, status, purchase_id, created_by, created_at
         FROM invoice_scans ORDER BY id DESC LIMIT 100`
      )
      .all();
  });

  ipcMain.handle('invoiceScan:get', (_e, id: number) => {
    requirePurchaseAccess();
    const row = getDb().prepare('SELECT * FROM invoice_scans WHERE id = ?').get(id) as
      | {
          id: number;
          image_path: string;
          source: string;
          raw_ocr_text: string | null;
          extracted_json: string | null;
          status: string;
          purchase_id: number | null;
          created_by: number | null;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    let extract: InvoiceOcrExtract = { dealer_name: '', lines: [] };
    try {
      extract = parseInvoiceOcrExtract(JSON.parse(row.extracted_json || '{}'));
    } catch {
      /* keep empty */
    }
    return { ...row, extract };
  });

  ipcMain.handle(
    'invoiceScan:confirm',
    (
      _e,
      payload: {
        scan_id: number;
        dealer_name: string;
        supplier_gstin?: string;
        supplier_phone?: string;
        invoice_no?: string;
        invoice_date?: string;
        tax_percent?: number;
        bill_discount?: number;
        paid?: number;
        notes?: string;
        lines: Array<
          InvoiceOcrLine & {
            medicine_id?: number | null;
            create_medicine?: boolean;
          }
        >;
      }
    ) => {
      const user = requirePurchaseAccess();
      const db = getDb();
      const scan = db.prepare('SELECT * FROM invoice_scans WHERE id = ?').get(payload.scan_id) as
        | { id: number; status: string; image_path: string }
        | undefined;
      if (!scan) return { ok: false as const, error: 'Scan not found' };
      if (scan.status === 'confirmed') {
        return { ok: false as const, error: 'Scan already confirmed' };
      }

      const dealer = (payload.dealer_name || '').trim();
      if (!dealer) return { ok: false as const, error: 'Dealer / supplier name is required' };
      const gstin = (payload.supplier_gstin || '').trim().toUpperCase();
      const phone = (payload.supplier_phone || '').trim();

      const lines = payload.lines || [];
      if (!lines.length) return { ok: false as const, error: 'Add at least one line' };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.medicine_name?.trim()) {
          return { ok: false as const, error: `Line ${i + 1}: medicine name required` };
        }
        const paidQty = Number(line.qty) || 0;
        const freeQty = Number(line.free_qty) || 0;
        if (paidQty + freeQty <= 0) {
          return { ok: false as const, error: `Line ${i + 1}: qty or free qty required` };
        }
        if (
          line.purchase_price == null ||
          line.purchase_price === ('' as unknown as number) ||
          !Number.isFinite(Number(line.purchase_price)) ||
          Number(line.purchase_price) < 0
        ) {
          return { ok: false as const, error: `Line ${i + 1}: purchase price required` };
        }
      }

      try {
        const result = db.transaction(() => {
          let supplier: { id: number } | undefined;
          if (gstin) {
            supplier = db
              .prepare(
                `SELECT id FROM suppliers WHERE active = 1 AND upper(coalesce(gstin,'')) = ? LIMIT 1`
              )
              .get(gstin) as { id: number } | undefined;
          }
          if (!supplier) {
            supplier = db
              .prepare('SELECT id FROM suppliers WHERE active = 1 AND lower(name) = lower(?)')
              .get(dealer) as { id: number } | undefined;
          }
          if (!supplier) {
            const s = db
              .prepare(`INSERT INTO suppliers (name, phone, gstin) VALUES (?, ?, ?)`)
              .run(dealer, phone || null, gstin || null);
            const supplierId = Number(s.lastInsertRowid);
            getServiceDb()
              .prepare(
                `INSERT INTO parties (org_type, name, local_supplier_id, active)
                 VALUES ('supplier', ?, ?, 1)`
              )
              .run(dealer, supplierId);
            supplier = { id: supplierId };
          } else {
            db.prepare(
              `UPDATE suppliers SET
                 name = CASE WHEN trim(name) = '' THEN ? ELSE name END,
                 phone = CASE WHEN ? != '' AND (phone IS NULL OR trim(phone) = '') THEN ? ELSE phone END,
                 gstin = CASE WHEN ? != '' AND (gstin IS NULL OR trim(gstin) = '') THEN ? ELSE gstin END
               WHERE id = ?`
            ).run(dealer, phone, phone || null, gstin, gstin || null, supplier.id);
          }

          const headerTax = Number(payload.tax_percent ?? 0) || 0;
          const discount = Math.max(0, Number(payload.bill_discount ?? 0) || 0);
          const paid = Number(payload.paid ?? 0) || 0;
          const purchase_date = (payload.invoice_date || '').trim() || today();
          const invoice_no =
            payload.invoice_no?.trim() ||
            nextInvoiceNo('purchase_prefix', 'purchases', 'invoice_no');

          if (payload.invoice_no?.trim()) {
            const dup = db
              .prepare(
                `SELECT id FROM purchases WHERE supplier_id = ? AND lower(invoice_no) = lower(?) LIMIT 1`
              )
              .get(supplier.id, invoice_no) as { id: number } | undefined;
            if (dup) {
              throw new Error(`Invoice ${invoice_no} already exists for this supplier`);
            }
          }

          const purchaseItems: Array<{
            medicine_id: number;
            batch_no: string;
            expiry_date: string;
            qty: number;
            free_qty: number;
            stock_qty: number;
            purchase_price: number;
            mrp: number;
            tax_percent: number;
            line_total: number;
          }> = [];

          for (const line of lines) {
            const name = line.medicine_name.trim();
            const hsn = (line.hsn || '').trim();
            let medicineId = line.medicine_id ? Number(line.medicine_id) : 0;
            if (medicineId) {
              const exists = db
                .prepare('SELECT id FROM medicines WHERE id = ? AND active = 1')
                .get(medicineId);
              if (!exists) medicineId = 0;
            }
            if (!medicineId) {
              const match = db
                .prepare(
                  `SELECT id FROM medicines WHERE active = 1 AND lower(name) = lower(?) LIMIT 1`
                )
                .get(name) as { id: number } | undefined;
              if (match) {
                medicineId = match.id;
              } else {
                const fuzzy = db
                  .prepare(
                    `SELECT id FROM medicines WHERE active = 1 AND lower(name) LIKE lower(?) ORDER BY length(name) LIMIT 1`
                  )
                  .get(`%${name}%`) as { id: number } | undefined;
                if (fuzzy && name.length >= 3) {
                  medicineId = fuzzy.id;
                } else {
                  const m = db
                    .prepare(
                      `INSERT INTO medicines (name, hsn, reorder_level, unit) VALUES (?, ?, 10, 'strip')`
                    )
                    .run(name, hsn || null);
                  medicineId = Number(m.lastInsertRowid);
                }
              }
            }
            if (hsn) {
              db.prepare(
                `UPDATE medicines SET hsn = CASE WHEN hsn IS NULL OR trim(hsn) = '' THEN ? ELSE hsn END WHERE id = ?`
              ).run(hsn, medicineId);
            }

            const qty = Number(line.qty) || 0;
            const free_qty = Math.max(0, Number(line.free_qty) || 0);
            const purchase_price = Number(line.purchase_price);
            const mrp = Number(line.mrp ?? purchase_price);
            const batch_no = (line.batch_no || 'NA').trim() || 'NA';
            const expiry_date =
              (line.expiry_date || '').trim() ||
              new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
            const tax_percent =
              line.tax_percent != null && Number.isFinite(Number(line.tax_percent))
                ? Number(line.tax_percent)
                : headerTax;

            purchaseItems.push({
              medicine_id: medicineId,
              batch_no,
              expiry_date,
              qty,
              free_qty,
              stock_qty: qty + free_qty,
              purchase_price,
              mrp,
              tax_percent,
              line_total: qty * purchase_price,
            });
          }

          let subtotal = 0;
          for (const item of purchaseItems) subtotal += item.line_total;
          const discountApplied = Math.min(discount, subtotal);
          const taxable = subtotal - discountApplied;
          let tax_amount = 0;
          if (subtotal > 0) {
            for (const item of purchaseItems) {
              const share = item.line_total / subtotal;
              tax_amount += ((item.line_total - discountApplied * share) * item.tax_percent) / 100;
            }
          }
          const total = taxable + tax_amount;

          const info = db
            .prepare(
              `INSERT INTO purchases
               (invoice_no, supplier_id, purchase_date, subtotal, discount, tax_amount, total, paid, notes, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              invoice_no,
              supplier.id,
              purchase_date,
              subtotal,
              discountApplied,
              tax_amount,
              total,
              paid,
              payload.notes ?? `OCR import scan #${payload.scan_id}`,
              user.id
            );
          const purchaseId = Number(info.lastInsertRowid);

          const insertItem = db.prepare(
            `INSERT INTO purchase_items
             (purchase_id, medicine_id, batch_id, batch_no, expiry_date, qty, free_qty, purchase_price, mrp, tax_percent, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );

          for (const item of purchaseItems) {
            let batch = db
              .prepare('SELECT id, qty FROM batches WHERE medicine_id = ? AND batch_no = ?')
              .get(item.medicine_id, item.batch_no) as { id: number; qty: number } | undefined;
            let batchId: number;
            if (batch) {
              db.prepare(
                `UPDATE batches SET qty = qty + ?, expiry_date = ?, mrp = ?, purchase_price = ?, supplier_id = ? WHERE id = ?`
              ).run(
                item.stock_qty,
                item.expiry_date,
                item.mrp,
                item.purchase_price,
                supplier.id,
                batch.id
              );
              batchId = batch.id;
            } else {
              const b = db
                .prepare(
                  `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty, supplier_id)
                   VALUES (?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  item.medicine_id,
                  item.batch_no,
                  item.expiry_date,
                  item.mrp,
                  item.purchase_price,
                  item.stock_qty,
                  supplier.id
                );
              batchId = Number(b.lastInsertRowid);
            }
            insertItem.run(
              purchaseId,
              item.medicine_id,
              batchId,
              item.batch_no,
              item.expiry_date,
              item.qty,
              item.free_qty,
              item.purchase_price,
              item.mrp,
              item.tax_percent,
              item.line_total
            );
            const after = db.prepare('SELECT qty FROM batches WHERE id = ?').get(batchId) as {
              qty: number;
            };
            writeStockLedger({
              medicine_id: item.medicine_id,
              batch_id: batchId,
              batch_no: item.batch_no,
              movement_type: 'purchase_receipt',
              qty_delta: item.stock_qty,
              qty_after: after.qty,
              source_type: 'purchase',
              source_id: purchaseId,
              actor_id: user.id,
            });
          }

          const due = total - paid;
          if (due > 0) {
            db.prepare('UPDATE suppliers SET balance = balance + ? WHERE id = ?').run(
              due,
              supplier.id
            );
          }

          const extract: InvoiceOcrExtract = {
            dealer_name: dealer,
            supplier_gstin: gstin || undefined,
            supplier_phone: phone || undefined,
            invoice_no: payload.invoice_no,
            invoice_date: payload.invoice_date,
            bill_discount: discountApplied || undefined,
            tax_percent: headerTax || undefined,
            lines: lines.map((l) => ({
              medicine_name: l.medicine_name,
              hsn: l.hsn,
              batch_no: l.batch_no,
              expiry_date: l.expiry_date,
              qty: Number(l.qty) || 0,
              free_qty: Number(l.free_qty) || 0,
              purchase_price: Number(l.purchase_price),
              mrp: l.mrp != null ? Number(l.mrp) : undefined,
              tax_percent: l.tax_percent != null ? Number(l.tax_percent) : undefined,
            })),
          };

          db.prepare(
            `UPDATE invoice_scans
             SET status = 'confirmed', purchase_id = ?, extracted_json = ?
             WHERE id = ?`
          ).run(purchaseId, JSON.stringify(extract), payload.scan_id);

          writeAudit(
            'invoice.scan.import',
            'invoice_scan',
            payload.scan_id,
            `purchase=${invoice_no} id=${purchaseId}`
          );

          return { id: purchaseId, invoice_no, supplier_id: supplier.id };
        })();

        return { ok: true as const, ...result };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : 'Confirm failed',
        };
      }
    }
  );

  ipcMain.handle('invoiceScan:discard', (_e, id: number) => {
    requirePurchaseAccess();
    getDb()
      .prepare(`UPDATE invoice_scans SET status = 'discarded' WHERE id = ? AND status = 'draft'`)
      .run(id);
    return { ok: true };
  });

  // ── Platform owner (SaaS business console) ────────────
  ipcMain.handle('platform:summary', () => {
    requirePlatformOwner();
    return platformSummary();
  });
  ipcMain.handle('platform:cloudActivity', async () => {
    requirePlatformOwner();
    try {
      const res = await fetch(`${CENTRAL_API_URL}/api/v1/owner/shops`, {
        headers: { 'x-platform-key': PLATFORM_OWNER_KEY },
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; shops?: unknown[]; counters?: unknown[]; activity?: unknown[] };
      if (!res.ok) return { ok: false, error: json.error || `HTTP ${res.status}`, shops: [], counters: [], activity: [] };
      return json;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Server unreachable',
        shops: [],
        counters: [],
        activity: [],
      };
    }
  });
  ipcMain.handle('cloud:registerShop', async () => {
    requireAdmin();
    try {
      return await registerMedicalShop();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Register failed' };
    }
  });
  ipcMain.handle('cloud:joinShop', async (_e, shopCode: string) => {
    requireAuth();
    try {
      return await joinMedicalShop(shopCode);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Join failed' };
    }
  });
  ipcMain.handle('platform:plans:list', (_e, activeOnly?: boolean) => {
    requirePlatformOwner();
    return listPlans(!!activeOnly);
  });
  ipcMain.handle('platform:plans:upsert', (_e, payload) => {
    requirePlatformOwner();
    try {
      return upsertPlan(payload);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Save failed' };
    }
  });
  ipcMain.handle('platform:stores:list', () => {
    requirePlatformOwner();
    return listStores();
  });
  ipcMain.handle('platform:stores:get', (_e, id: number) => {
    requirePlatformOwner();
    return getStore(id) || null;
  });
  ipcMain.handle('platform:stores:create', async (_e, payload) => {
    requirePlatformOwner();
    try {
      return await createStore(payload);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Create failed' };
    }
  });
  ipcMain.handle('platform:stores:update', (_e, id: number, payload) => {
    requirePlatformOwner();
    try {
      return updateStore(id, payload);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Update failed' };
    }
  });
  ipcMain.handle('platform:stores:provisionLogin', (_e, storeId: number, opts?: { username?: string; password?: string }) => {
    requirePlatformOwner();
    return provisionStoreLogin(storeId, opts);
  });
  ipcMain.handle(
    'platform:stores:resetPassword',
    (_e, storeId: number, password?: string) => {
      requirePlatformOwner();
      return resetStoreLoginPassword(storeId, password);
    }
  );
  ipcMain.handle('platform:recharges:list', (_e, storeId?: number) => {
    requirePlatformOwner();
    return listRecharges(storeId);
  });
  ipcMain.handle('platform:recharges:create', (_e, payload) => {
    const user = requirePlatformOwner();
    return addRecharge({ ...payload, created_by: user.id });
  });
  ipcMain.handle('platform:billing:list', (_e, storeId?: number) => {
    requirePlatformOwner();
    return listBilling(storeId);
  });
  ipcMain.handle('platform:billing:create', (_e, payload) => {
    const user = requirePlatformOwner();
    return addBilling({ ...payload, created_by: user.id });
  });
}
