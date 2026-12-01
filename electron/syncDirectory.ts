/**
 * Push shop staff + master data into the cloud outbox so mobile/desktop stay aligned.
 */
import { createHash } from 'node:crypto';
import { getActiveStoreId, getCatalogDb, getLocalDb } from './db';

function fingerprint(parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

function enqueueTyped(type: string, payload: Record<string, unknown>, operationId: string) {
  try {
    getLocalDb()
      .prepare(
        `INSERT INTO sync_outbox (operation_id, operation_type, payload, status)
         VALUES (?, ?, ?, 'pending')
         ON CONFLICT(operation_id) DO NOTHING`
      )
      .run(operationId, type, JSON.stringify({ ...payload, operationId }));
  } catch {
    /* outbox may be missing until schema migrate */
  }
}

export function enqueueUserRecord(row: {
  username: string;
  password_hash: string;
  full_name: string;
  role: string;
  active: number;
  must_change_password: number;
  supplier_id?: number | null;
}) {
  if (!row.username || row.role === 'platform_owner') return;
  let supplierName: string | null = null;
  if (row.supplier_id) {
    const s = getLocalDb()
      .prepare(`SELECT name FROM suppliers WHERE id = ?`)
      .get(row.supplier_id) as { name: string } | undefined;
    supplierName = s?.name || null;
  }
  const payload = {
    username: row.username.trim().toLowerCase(),
    password_hash: row.password_hash,
    full_name: row.full_name || row.username,
    role: row.role,
    active: row.active ? 1 : 0,
    must_change_password: row.must_change_password ? 1 : 0,
    supplier_name: supplierName,
  };
  const opId = `user_${payload.username}_${fingerprint([
    payload.password_hash,
    payload.full_name,
    payload.role,
    payload.active,
    payload.must_change_password,
    payload.supplier_name,
  ])}`;
  enqueueTyped('user.upsert', payload, opId);
}

/** Queue every shop staff account for the active store (or all non-platform users on mobile-style single DB). */
export function enqueueStaffDirectory() {
  const storeId = getActiveStoreId();
  const catalog = getCatalogDb();
  const hasStoreId = (
    catalog.prepare(`PRAGMA table_info(users)`).all() as { name: string }[]
  ).some((c) => c.name === 'store_id');

  const rows = (
    hasStoreId && storeId
      ? catalog
          .prepare(
            `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
             FROM users
             WHERE role != 'platform_owner' AND (store_id = ? OR store_id IS NULL)
             ORDER BY id`
          )
          .all(storeId)
      : catalog
          .prepare(
            `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
             FROM users
             WHERE role != 'platform_owner'
             ORDER BY id`
          )
          .all()
  ) as Array<{
    username: string;
    password_hash: string;
    full_name: string;
    role: string;
    active: number;
    must_change_password: number;
    supplier_id: number | null;
  }>;

  for (const row of rows) enqueueUserRecord(row);
  return rows.length;
}

export function enqueueMasterDataDirectory() {
  const db = getLocalDb();
  let count = 0;

  const suppliers = db
    .prepare(`SELECT name, phone, email, gstin, address FROM suppliers ORDER BY id`)
    .all() as Array<Record<string, unknown>>;
  for (const s of suppliers) {
    const name = String(s.name || '').trim();
    if (!name) continue;
    const payload = {
      name,
      phone: s.phone || '',
      email: s.email || '',
      gstin: s.gstin || '',
      address: s.address || '',
    };
    enqueueTyped(
      'supplier.upsert',
      payload,
      `supplier_${fingerprint([payload.name.toLowerCase(), payload.phone, payload.gstin])}`
    );
    count++;
  }

  const medicines = db
    .prepare(
      `SELECT name, generic_name, manufacturer, category, hsn, barcode, unit, reorder_level, active
       FROM medicines ORDER BY id`
    )
    .all() as Array<Record<string, unknown>>;
  for (const m of medicines) {
    const name = String(m.name || '').trim();
    if (!name) continue;
    const payload = {
      name,
      generic_name: m.generic_name || '',
      manufacturer: m.manufacturer || '',
      category: m.category || '',
      hsn: m.hsn || '',
      barcode: m.barcode || '',
      unit: m.unit || 'strip',
      reorder_level: Number(m.reorder_level) || 0,
      active: m.active === 0 ? 0 : 1,
    };
    enqueueTyped(
      'medicine.upsert',
      payload,
      `medicine_${fingerprint([
        payload.name.toLowerCase(),
        payload.generic_name,
        payload.manufacturer,
        payload.category,
        payload.hsn,
        payload.barcode,
        payload.unit,
        payload.reorder_level,
        payload.active,
      ])}`
    );
    count++;
  }

  const customers = db
    .prepare(`SELECT name, phone, email, address FROM customers ORDER BY id`)
    .all() as Array<Record<string, unknown>>;
  for (const c of customers) {
    const name = String(c.name || '').trim();
    if (!name) continue;
    const payload = {
      name,
      phone: c.phone || '',
      email: c.email || '',
      address: c.address || '',
    };
    enqueueTyped(
      'customer.upsert',
      payload,
      `customer_${fingerprint([payload.name.toLowerCase(), payload.phone])}`
    );
    count++;
  }

  const batches = db
    .prepare(
      `SELECT b.batch_no, b.expiry_date, b.mrp, b.purchase_price, b.qty, b.supplier_id, m.name AS medicine_name
       FROM batches b
       JOIN medicines m ON m.id = b.medicine_id
       ORDER BY b.id`
    )
    .all() as Array<Record<string, unknown>>;
  for (const b of batches) {
    const batchNo = String(b.batch_no || '').trim();
    const medicineName = String(b.medicine_name || '').trim();
    if (!batchNo || !medicineName) continue;
    let supplierName: string | null = null;
    if (b.supplier_id) {
      const s = db.prepare(`SELECT name FROM suppliers WHERE id = ?`).get(b.supplier_id) as
        | { name: string }
        | undefined;
      supplierName = s?.name || null;
    }
    const payload = {
      batch_no: batchNo,
      medicine_name: medicineName,
      expiry_date: b.expiry_date || null,
      mrp: Number(b.mrp) || 0,
      purchase_price: Number(b.purchase_price) || 0,
      qty: Number(b.qty) || 0,
      supplier_name: supplierName,
    };
    enqueueTyped(
      'batch.upsert',
      payload,
      `batch_${fingerprint([
        payload.medicine_name.toLowerCase(),
        payload.batch_no,
        payload.expiry_date,
        payload.mrp,
        payload.purchase_price,
        payload.qty,
        payload.supplier_name,
      ])}`
    );
    count++;
  }

  return count;
}

/** Call before each online sync / after join so peers receive current directory. */
export function enqueueShopDirectoryForSync() {
  const staff = enqueueStaffDirectory();
  const master = enqueueMasterDataDirectory();
  return { staff, master };
}
