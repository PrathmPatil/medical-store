import { randomBytes } from 'node:crypto';
import { ensureStoreDatabase, getCatalogDb, syncUsersToService } from './db';
import { hashPassword } from './crypto';
import { CENTRAL_API_URL, PLATFORM_OWNER_KEY } from './central';
import { enqueueUserRecord } from './syncDirectory';

function getDb() {
  return getCatalogDb();
}

/** One-time password for new/reset store logins (not a fixed default). */
export function generateTempPassword(bytes = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = randomBytes(bytes);
  let out = '';
  for (let i = 0; i < bytes; i++) out += alphabet[buf[i]! % alphabet.length];
  return `Pc${out}!`;
}

export type PlatformPlan = {
  id: number;
  code: string;
  name: string;
  price_monthly: number;
  price_yearly: number;
  max_devices: number;
  features: string;
  active: number;
};

export type PlatformStore = {
  id: number;
  code: string;
  name: string;
  owner_name: string;
  phone: string;
  email: string;
  city: string;
  address: string;
  status: string;
  plan_id: number | null;
  plan_name?: string;
  plan_code?: string;
  subscribed_until: string | null;
  credit_balance: number;
  login_username?: string | null;
  login_user_id?: number | null;
  shop_code?: string | null;
  cloud_organization_id?: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
};

function ensureStoreLoginColumns() {
  const db = getDb();
  const cols = db.prepare(`PRAGMA table_info(platform_stores)`).all() as { name: string }[];
  if (!cols.length) return;
  if (!cols.some((c) => c.name === 'login_username')) {
    db.exec(`ALTER TABLE platform_stores ADD COLUMN login_username TEXT`);
  }
  if (!cols.some((c) => c.name === 'login_user_id')) {
    db.exec(`ALTER TABLE platform_stores ADD COLUMN login_user_id INTEGER`);
  }
  if (!cols.some((c) => c.name === 'shop_code')) {
    db.exec(`ALTER TABLE platform_stores ADD COLUMN shop_code TEXT`);
  }
  if (!cols.some((c) => c.name === 'cloud_organization_id')) {
    db.exec(`ALTER TABLE platform_stores ADD COLUMN cloud_organization_id TEXT`);
  }
}

async function provisionCloudShop(input: { name: string; ownerName?: string; storeCode?: string }) {
  try {
    const res = await fetch(`${CENTRAL_API_URL}/api/v1/owner/provision-shop`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-platform-key': PLATFORM_OWNER_KEY,
      },
      body: JSON.stringify({
        name: input.name,
        ownerName: input.ownerName,
        storeCode: input.storeCode,
      }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      error?: string;
      organizationId?: string;
      shopCode?: string;
      name?: string;
    };
    if (!res.ok || !json.organizationId || !json.shopCode) {
      return { ok: false as const, error: json.error || `HTTP ${res.status}` };
    }
    return {
      ok: true as const,
      organizationId: json.organizationId,
      shopCode: json.shopCode,
      name: json.name || input.name,
    };
  } catch (err) {
    return {
      ok: false as const,
      error: err instanceof Error ? err.message : 'Cloud shop provision failed',
    };
  }
}

/** Username from store code: "SHOP-001" / "Krishna Medical" → shop001 / krishnamedical */
export function suggestLoginUsername(code: string, name?: string) {
  const base = (code || name || 'store')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 24);
  return base || `store${Date.now().toString(36)}`;
}

export function platformSummary() {
  backfillBillingFromRecharges();
  const db = getDb();
  const stores = db.prepare(`SELECT COUNT(*) as c FROM platform_stores`).get() as { c: number };
  const active = db
    .prepare(`SELECT COUNT(*) as c FROM platform_stores WHERE status = 'active'`)
    .get() as { c: number };
  const trial = db
    .prepare(`SELECT COUNT(*) as c FROM platform_stores WHERE status = 'trial'`)
    .get() as { c: number };
  const suspended = db
    .prepare(`SELECT COUNT(*) as c FROM platform_stores WHERE status = 'suspended'`)
    .get() as { c: number };
  const rechargeMonth = db
    .prepare(
      `SELECT COALESCE(SUM(amount),0) as total FROM platform_recharges
       WHERE created_at >= date('now','start of month')`
    )
    .get() as { total: number };
  const billingMonth = db
    .prepare(
      `SELECT COALESCE(SUM(amount),0) as total FROM platform_billing
       WHERE created_at >= date('now','start of month') AND status = 'paid'`
    )
    .get() as { total: number };
  const expiring = db
    .prepare(
      `SELECT COUNT(*) as c FROM platform_stores
       WHERE subscribed_until IS NOT NULL
         AND subscribed_until <= date('now', '+14 days')
         AND status = 'active'`
    )
    .get() as { c: number };

  return {
    storeCount: stores.c,
    activeStores: active.c,
    trialStores: trial.c,
    suspendedStores: suspended.c,
    rechargeThisMonth: rechargeMonth.total,
    billingThisMonth: billingMonth.total,
    expiringSoon: expiring.c,
  };
}

export function listPlans(activeOnly = false): PlatformPlan[] {
  const sql = activeOnly
    ? `SELECT * FROM platform_plans WHERE active = 1 ORDER BY price_monthly`
    : `SELECT * FROM platform_plans ORDER BY price_monthly`;
  return getDb().prepare(sql).all() as PlatformPlan[];
}

export function upsertPlan(payload: {
  id?: number;
  code: string;
  name: string;
  price_monthly: number;
  price_yearly: number;
  max_devices: number;
  features: string;
  active: number;
}) {
  const db = getDb();
  if (payload.id) {
    db.prepare(
      `UPDATE platform_plans
       SET code = ?, name = ?, price_monthly = ?, price_yearly = ?, max_devices = ?, features = ?, active = ?
       WHERE id = ?`
    ).run(
      payload.code,
      payload.name,
      payload.price_monthly,
      payload.price_yearly,
      payload.max_devices,
      payload.features,
      payload.active ? 1 : 0,
      payload.id
    );
    return { ok: true as const, id: payload.id };
  }
  const res = db
    .prepare(
      `INSERT INTO platform_plans (code, name, price_monthly, price_yearly, max_devices, features, active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      payload.code,
      payload.name,
      payload.price_monthly,
      payload.price_yearly,
      payload.max_devices,
      payload.features,
      payload.active ? 1 : 0
    );
  return { ok: true as const, id: Number(res.lastInsertRowid) };
}

export function listStores(): PlatformStore[] {
  ensureStoreLoginColumns();
  return getDb()
    .prepare(
      `SELECT s.*, p.name as plan_name, p.code as plan_code
       FROM platform_stores s
       LEFT JOIN platform_plans p ON p.id = s.plan_id
       ORDER BY s.id DESC`
    )
    .all() as PlatformStore[];
}

export function getStore(id: number): PlatformStore | undefined {
  ensureStoreLoginColumns();
  return getDb()
    .prepare(
      `SELECT s.*, p.name as plan_name, p.code as plan_code
       FROM platform_stores s
       LEFT JOIN platform_plans p ON p.id = s.plan_id
       WHERE s.id = ?`
    )
    .get(id) as PlatformStore | undefined;
}

function createStoreAdminLogin(opts: {
  storeId: number;
  storeCode: string;
  storeName: string;
  ownerName?: string;
  username?: string;
  password?: string;
}) {
  const db = getCatalogDb();
  ensureStoreLoginColumns();
  let username = (opts.username || suggestLoginUsername(opts.storeCode, opts.storeName)).trim().toLowerCase();
  if (username.length < 3) username = `store${opts.storeId}`;
  const password =
    opts.password && opts.password.length >= 8 ? opts.password : generateTempPassword();

  const taken = db.prepare(`SELECT id FROM users WHERE username = ?`).get(username) as
    | { id: number }
    | undefined;
  if (taken) {
    username = `${username}${opts.storeId}`;
  }

  const fullName = opts.ownerName?.trim() || `${opts.storeName} Admin`;
  const cols = db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  const hasStoreId = cols.some((c) => c.name === 'store_id');
  const info = hasStoreId
    ? db
        .prepare(
          `INSERT INTO users (username, password_hash, full_name, role, supplier_id, must_change_password, active, store_id)
           VALUES (?, ?, ?, 'admin', NULL, 1, 1, ?)`
        )
        .run(username, hashPassword(password), fullName, opts.storeId)
    : db
        .prepare(
          `INSERT INTO users (username, password_hash, full_name, role, supplier_id, must_change_password, active)
           VALUES (?, ?, ?, 'admin', NULL, 1, 1)`
        )
        .run(username, hashPassword(password), fullName);

  const userId = Number(info.lastInsertRowid);
  db.prepare(
    `UPDATE platform_stores
     SET login_username = ?, login_user_id = ?, updated_at = datetime('now','localtime')
     WHERE id = ?`
  ).run(username, userId, opts.storeId);

  return { username, password, userId, must_change_password: true };
}

export function provisionStoreLogin(
  storeId: number,
  opts?: { username?: string; password?: string }
) {
  const store = getStore(storeId);
  if (!store) return { ok: false as const, error: 'Store not found' };
  if (store.login_user_id && store.login_username) {
    return {
      ok: false as const,
      error: `Login already exists: ${store.login_username}. Use reset password if needed.`,
      username: store.login_username,
    };
  }
  try {
    const login = createStoreAdminLogin({
      storeId,
      storeCode: store.code,
      storeName: store.name,
      ownerName: store.owner_name,
      username: opts?.username,
      password: opts?.password,
    });
    ensureStoreDatabase(storeId);
    try {
      syncUsersToService();
    } catch {
      /* optional */
    }
    try {
      const { activateStoreDatabase } = require('./db') as typeof import('./db');
      activateStoreDatabase(storeId);
      const row = getCatalogDb()
        .prepare(
          `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
           FROM users WHERE id = ?`
        )
        .get(login.userId) as Parameters<typeof enqueueUserRecord>[0] | undefined;
      if (row) enqueueUserRecord(row);
    } catch {
      /* sync optional until shop DB ready */
    }
    return { ok: true as const, ...login };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Could not create login' };
  }
}

export function resetStoreLoginPassword(storeId: number, password?: string) {
  const store = getStore(storeId);
  if (!store?.login_user_id) {
    return { ok: false as const, error: 'No login for this store yet. Create login first.' };
  }
  const next = password && password.length >= 8 ? password : generateTempPassword();
  getDb()
    .prepare(`UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?`)
    .run(hashPassword(next), store.login_user_id);
  try {
    const { activateStoreDatabase } = require('./db') as typeof import('./db');
    activateStoreDatabase(storeId);
    const row = getCatalogDb()
      .prepare(
        `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
         FROM users WHERE id = ?`
      )
      .get(store.login_user_id) as Parameters<typeof enqueueUserRecord>[0] | undefined;
    if (row) enqueueUserRecord(row);
  } catch {
    /* sync optional */
  }
  return {
    ok: true as const,
    username: store.login_username,
    password: next,
    must_change_password: true,
  };
}

export async function createStore(payload: {
  code: string;
  name: string;
  owner_name?: string;
  phone?: string;
  email?: string;
  city?: string;
  address?: string;
  status?: string;
  plan_id?: number | null;
  subscribed_until?: string | null;
  notes?: string;
  login_username?: string;
  login_password?: string;
}) {
  ensureStoreLoginColumns();
  const db = getDb();
  type LoginCreds = {
    username: string;
    password: string;
    userId: number;
    must_change_password: boolean;
  };
  const result = {
    storeId: 0,
    login: null as LoginCreds | null,
    shopCode: null as string | null,
    cloudOrganizationId: null as string | null,
  };

  const cloud = await provisionCloudShop({
    name: payload.name,
    ownerName: payload.owner_name,
    storeCode: payload.code,
  });
  if (cloud.ok) {
    result.shopCode = cloud.shopCode;
    result.cloudOrganizationId = cloud.organizationId;
  }

  const tx = db.transaction(() => {
    const res = db
      .prepare(
        `INSERT INTO platform_stores
         (code, name, owner_name, phone, email, city, address, status, plan_id, subscribed_until, notes, shop_code, cloud_organization_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        payload.code.trim(),
        payload.name.trim(),
        payload.owner_name || '',
        payload.phone || '',
        payload.email || '',
        payload.city || '',
        payload.address || '',
        payload.status || 'trial',
        payload.plan_id || null,
        payload.subscribed_until || null,
        payload.notes || '',
        result.shopCode,
        result.cloudOrganizationId
      );
    result.storeId = Number(res.lastInsertRowid);
    result.login = createStoreAdminLogin({
      storeId: result.storeId,
      storeCode: payload.code,
      storeName: payload.name,
      ownerName: payload.owner_name,
      username: payload.login_username,
      password: payload.login_password,
    });
  });
  tx();
  if (result.storeId) {
    try {
      ensureStoreDatabase(result.storeId);
    } catch (err) {
      console.error('[platform] ensureStoreDatabase failed:', err);
    }
  }
  try {
    syncUsersToService();
  } catch {
    /* optional */
  }

  return {
    ok: true as const,
    id: result.storeId,
    login_username: result.login?.username,
    login_password: result.login?.password,
    shop_code: result.shopCode,
    cloud_organization_id: result.cloudOrganizationId,
    cloud_error: cloud.ok ? undefined : cloud.error,
  };
}

export function updateStore(
  id: number,
  payload: {
    code: string;
    name: string;
    owner_name?: string;
    phone?: string;
    email?: string;
    city?: string;
    address?: string;
    status?: string;
    plan_id?: number | null;
    subscribed_until?: string | null;
    notes?: string;
  }
) {
  getDb()
    .prepare(
      `UPDATE platform_stores SET
         code = ?, name = ?, owner_name = ?, phone = ?, email = ?, city = ?, address = ?,
         status = ?, plan_id = ?, subscribed_until = ?, notes = ?,
         updated_at = datetime('now','localtime')
       WHERE id = ?`
    )
    .run(
      payload.code.trim(),
      payload.name.trim(),
      payload.owner_name || '',
      payload.phone || '',
      payload.email || '',
      payload.city || '',
      payload.address || '',
      payload.status || 'active',
      payload.plan_id || null,
      payload.subscribed_until || null,
      payload.notes || '',
      id
    );
  return { ok: true as const };
}

function ensureBillingRechargeLink(db: ReturnType<typeof getDb>) {
  const cols = db.prepare(`PRAGMA table_info(platform_billing)`).all() as { name: string }[];
  if (cols.length && !cols.some((c) => c.name === 'recharge_id')) {
    db.exec(`ALTER TABLE platform_billing ADD COLUMN recharge_id INTEGER`);
  }
}

/** Create paid billing invoice rows for any recharges that were never billed. */
export function backfillBillingFromRecharges() {
  const db = getDb();
  ensureBillingRechargeLink(db);
  const missing = db
    .prepare(
      `SELECT r.* FROM platform_recharges r
       WHERE NOT EXISTS (
         SELECT 1 FROM platform_billing b WHERE b.recharge_id = r.id
       )
       ORDER BY r.id`
    )
    .all() as {
    id: number;
    store_id: number;
    amount: number;
    method: string;
    reference: string;
    notes: string;
    created_by: number | null;
    created_at: string;
  }[];

  const insert = db.prepare(
    `INSERT INTO platform_billing
     (store_id, invoice_no, amount, period_label, status, paid_at, notes, created_by, recharge_id)
     VALUES (?, ?, ?, ?, 'paid', ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    for (const r of missing) {
      const invoiceNo = `RCH-${r.id}-${Date.now().toString(36).toUpperCase()}`;
      const period =
        r.created_at?.slice(0, 7) ||
        new Date().toLocaleString('en-IN', { month: 'short', year: 'numeric' });
      const noteParts = [
        `Auto from recharge #${r.id}`,
        r.method ? `via ${r.method}` : '',
        r.reference ? `ref ${r.reference}` : '',
        r.notes || '',
      ].filter(Boolean);
      insert.run(
        r.store_id,
        invoiceNo,
        r.amount,
        period,
        r.created_at || new Date().toISOString().slice(0, 19).replace('T', ' '),
        noteParts.join(' · '),
        r.created_by,
        r.id
      );
    }
  });
  tx();
  return { created: missing.length };
}

export function addRecharge(payload: {
  store_id: number;
  amount: number;
  method?: string;
  reference?: string;
  notes?: string;
  created_by?: number;
  extend_days?: number;
}) {
  const db = getDb();
  ensureBillingRechargeLink(db);
  const store = getStore(payload.store_id);
  if (!store) return { ok: false as const, error: 'Store not found' };
  if (!(payload.amount > 0)) return { ok: false as const, error: 'Amount must be > 0' };

  let invoiceNo = '';
  const tx = db.transaction(() => {
    const rechargeInfo = db
      .prepare(
        `INSERT INTO platform_recharges (store_id, amount, method, reference, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        payload.store_id,
        payload.amount,
        payload.method || 'upi',
        payload.reference || '',
        payload.notes || '',
        payload.created_by || null
      );
    const rechargeId = Number(rechargeInfo.lastInsertRowid);

    db.prepare(
      `UPDATE platform_stores
       SET credit_balance = credit_balance + ?, updated_at = datetime('now','localtime')
       WHERE id = ?`
    ).run(payload.amount, payload.store_id);

    if (payload.extend_days && payload.extend_days > 0) {
      const base = store.subscribed_until || new Date().toISOString().slice(0, 10);
      db.prepare(
        `UPDATE platform_stores
         SET subscribed_until = date(?, '+' || ? || ' days'),
             status = CASE WHEN status = 'suspended' THEN 'active' ELSE status END,
             updated_at = datetime('now','localtime')
         WHERE id = ?`
      ).run(base, payload.extend_days, payload.store_id);
    }

    // Recharge always creates a paid billing invoice
    invoiceNo = `RCH-${rechargeId}-${Date.now().toString(36).toUpperCase()}`;
    const period = new Date().toLocaleString('en-IN', { month: 'short', year: 'numeric' });
    const noteParts = [
      `From recharge #${rechargeId}`,
      payload.method ? `via ${payload.method}` : '',
      payload.reference ? `ref ${payload.reference}` : '',
      payload.notes || '',
    ].filter(Boolean);
    const paidAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
    db.prepare(
      `INSERT INTO platform_billing
       (store_id, invoice_no, amount, period_label, status, paid_at, notes, created_by, recharge_id)
       VALUES (?, ?, ?, ?, 'paid', ?, ?, ?, ?)`
    ).run(
      payload.store_id,
      invoiceNo,
      payload.amount,
      period,
      paidAt,
      noteParts.join(' · '),
      payload.created_by || null,
      rechargeId
    );
  });
  tx();
  return { ok: true as const, invoice_no: invoiceNo };
}

export function listRecharges(storeId?: number) {
  if (storeId) {
    return getDb()
      .prepare(
        `SELECT r.*, s.name as store_name, s.code as store_code
         FROM platform_recharges r
         JOIN platform_stores s ON s.id = r.store_id
         WHERE r.store_id = ?
         ORDER BY r.id DESC`
      )
      .all(storeId);
  }
  return getDb()
    .prepare(
      `SELECT r.*, s.name as store_name, s.code as store_code
       FROM platform_recharges r
       JOIN platform_stores s ON s.id = r.store_id
       ORDER BY r.id DESC LIMIT 200`
    )
    .all();
}

export function addBilling(payload: {
  store_id: number;
  amount: number;
  period_label?: string;
  status?: string;
  notes?: string;
  created_by?: number;
}) {
  const store = getStore(payload.store_id);
  if (!store) return { ok: false as const, error: 'Store not found' };
  if (!(payload.amount > 0)) return { ok: false as const, error: 'Amount must be > 0' };

  const invoiceNo = `PLT-${Date.now().toString(36).toUpperCase()}`;
  const status = payload.status || 'paid';
  getDb()
    .prepare(
      `INSERT INTO platform_billing
       (store_id, invoice_no, amount, period_label, status, paid_at, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      payload.store_id,
      invoiceNo,
      payload.amount,
      payload.period_label || '',
      status,
      status === 'paid' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null,
      payload.notes || '',
      payload.created_by || null
    );
  return { ok: true as const, invoice_no: invoiceNo };
}

export function listBilling(storeId?: number) {
  backfillBillingFromRecharges();
  if (storeId) {
    return getDb()
      .prepare(
        `SELECT b.*, s.name as store_name, s.code as store_code
         FROM platform_billing b
         JOIN platform_stores s ON s.id = b.store_id
         WHERE b.store_id = ?
         ORDER BY b.id DESC`
      )
      .all(storeId);
  }
  return getDb()
    .prepare(
      `SELECT b.*, s.name as store_name, s.code as store_code
       FROM platform_billing b
       JOIN platform_stores s ON s.id = b.store_id
       ORDER BY b.id DESC LIMIT 200`
    )
    .all();
}
