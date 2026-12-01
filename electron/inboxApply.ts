import { getCatalogDb, getLocalDb } from './db';
import { getActiveStoreId } from './storeContext';

type Outcome = 'applied' | 'pending' | 'skipped';
type Db = ReturnType<typeof getLocalDb>;
type Row = Record<string, unknown>;

function findBatch(db: Db, batchNo: string, medicineName: string) {
  if (batchNo && medicineName) {
    const row = db
      .prepare(
        `SELECT b.id AS batch_id, b.medicine_id, b.qty
         FROM batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.batch_no = ? AND lower(trim(m.name)) = lower(trim(?))
         ORDER BY b.qty DESC
         LIMIT 1`
      )
      .get(batchNo, medicineName) as { batch_id: number; medicine_id: number; qty: number } | undefined;
    if (row) return row;
  }
  if (batchNo) {
    const rows = db
      .prepare(`SELECT id AS batch_id, medicine_id, qty FROM batches WHERE batch_no = ?`)
      .all(batchNo) as Array<{ batch_id: number; medicine_id: number; qty: number }>;
    if (rows.length === 1) return rows[0];
  }
  return undefined;
}

function applySaleCreate(db: Db, payload: Row): Outcome {
  const invoice = String(payload.invoice_no || '');
  const operationId = String(payload.operationId || '');
  const items = Array.isArray(payload.items) ? (payload.items as Row[]) : [];
  if (!invoice || items.length === 0) return 'skipped';

  const existing = db
    .prepare(`SELECT id FROM sales WHERE (? != '' AND operation_id = ?) OR invoice_no = ?`)
    .get(operationId, operationId, invoice);
  if (existing) return 'skipped';

  const lines: Array<{ item: Row; batch: { batch_id: number; medicine_id: number; qty: number } }> = [];
  for (const item of items) {
    const batch = findBatch(db, String(item.batch_no || ''), String(item.medicine_name || ''));
    if (!batch) return 'pending';
    lines.push({ item, batch });
  }

  const write = db.transaction(() => {
    let customerId: number | null = null;
    const name = payload.customer_name ? String(payload.customer_name).trim() : '';
    if (name) {
      const customer = db
        .prepare(`SELECT id FROM customers WHERE lower(name) = lower(?) LIMIT 1`)
        .get(name) as { id: number } | undefined;
      if (customer) customerId = customer.id;
      else {
        const info = db
          .prepare(`INSERT INTO customers (name, phone) VALUES (?, ?)`)
          .run(name, payload.customer_phone ? String(payload.customer_phone) : null);
        customerId = Number(info.lastInsertRowid);
      }
    }

    const info = db
      .prepare(
        `INSERT INTO sales
           (invoice_no, customer_id, sale_date, subtotal, discount, tax_amount, total, paid,
            payment_method, status, created_by, operation_id, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', NULL, ?, 'synced')`
      )
      .run(
        invoice,
        customerId,
        String(payload.sale_date || new Date().toISOString().slice(0, 10)),
        Number(payload.subtotal) || 0,
        Number(payload.discount) || 0,
        Number(payload.tax_amount) || 0,
        Number(payload.total) || 0,
        Number(payload.paid) || 0,
        String(payload.payment_method || 'cash'),
        operationId || null
      );
    const saleId = Number(info.lastInsertRowid);
    const paid = Number(payload.paid) || 0;
    if (paid > 0) {
      db.prepare(`INSERT INTO sale_payments (sale_id, method, amount) VALUES (?, ?, ?)`).run(
        saleId,
        String(payload.payment_method || 'cash'),
        paid
      );
    }

    const insertItem = db.prepare(
      `INSERT INTO sale_items
         (sale_id, medicine_id, batch_id, batch_no, qty, mrp, discount, tax_percent, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const dec = db.prepare(
      `UPDATE batches SET qty = CASE WHEN qty - ? < 0 THEN 0 ELSE qty - ? END WHERE id = ?`
    );
    const qtyOf = db.prepare(`SELECT qty FROM batches WHERE id = ?`);
    const ledger = db.prepare(
      `INSERT INTO stock_ledger
         (medicine_id, batch_id, batch_no, movement_type, qty_delta, qty_after, source_type, source_id, reason, actor_id)
       VALUES (?, ?, ?, 'sale', ?, ?, 'sale', ?, 'remote sync', NULL)`
    );

    for (const line of lines) {
      const qty = Number(line.item.qty) || 0;
      insertItem.run(
        saleId,
        line.batch.medicine_id,
        line.batch.batch_id,
        String(line.item.batch_no || ''),
        qty,
        Number(line.item.mrp) || 0,
        Number(line.item.discount) || 0,
        Number(line.item.tax_percent) || 0,
        Number(line.item.line_total) || 0
      );
      dec.run(qty, qty, line.batch.batch_id);
      const after = qtyOf.get(line.batch.batch_id) as { qty: number };
      ledger.run(
        line.batch.medicine_id,
        line.batch.batch_id,
        String(line.item.batch_no || ''),
        -qty,
        after.qty,
        saleId
      );
    }
  });

  write();
  return 'applied';
}

function applySaleVoid(db: Db, payload: Row): Outcome {
  const invoice = String(payload.invoice_no || '');
  if (!invoice) return 'skipped';
  const sale = db.prepare(`SELECT * FROM sales WHERE invoice_no = ?`).get(invoice) as
    | { id: number; status?: string }
    | undefined;
  if (!sale) return 'pending';
  if (String(sale.status || 'posted') === 'voided') return 'skipped';

  const items = db.prepare(`SELECT * FROM sale_items WHERE sale_id = ?`).all(sale.id) as Array<{
    medicine_id: number;
    batch_id: number;
    batch_no: string;
    qty: number;
  }>;

  const write = db.transaction(() => {
    for (const item of items) {
      db.prepare(`UPDATE batches SET qty = qty + ? WHERE id = ?`).run(item.qty, item.batch_id);
      const after = db.prepare(`SELECT qty FROM batches WHERE id = ?`).get(item.batch_id) as { qty: number };
      db.prepare(
        `INSERT INTO stock_ledger
           (medicine_id, batch_id, batch_no, movement_type, qty_delta, qty_after, source_type, source_id, reason, actor_id)
         VALUES (?, ?, ?, 'sale_void', ?, ?, 'sale_void', ?, ?, NULL)`
      ).run(
        item.medicine_id,
        item.batch_id,
        item.batch_no,
        item.qty,
        after.qty,
        sale.id,
        String(payload.reason || 'remote void')
      );
    }
    db.prepare(
      `UPDATE sales SET status = 'voided', void_reason = ?, voided_at = datetime('now','localtime') WHERE id = ?`
    ).run(String(payload.reason || 'remote void'), sale.id);
  });
  write();
  return 'applied';
}

function applyUserUpsert(_shopDb: Db, payload: Row): Outcome {
  const username = String(payload.username || '')
    .trim()
    .toLowerCase();
  const passwordHash = String(payload.password_hash || '');
  const role = String(payload.role || 'shop');
  if (!username || !passwordHash || role === 'platform_owner') return 'skipped';

  const catalog = getCatalogDb();
  let supplierId: number | null = null;
  const supplierName = payload.supplier_name ? String(payload.supplier_name).trim() : '';
  if (supplierName) {
    try {
      const shop = getLocalDb();
      const existing = shop
        .prepare(`SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`)
        .get(supplierName) as { id: number } | undefined;
      if (existing) supplierId = existing.id;
    } catch {
      supplierId = null;
    }
  }

  try {
    const row = catalog
      .prepare(`SELECT id FROM users WHERE lower(username) = lower(?)`)
      .get(username) as { id: number } | undefined;
    const fullName = String(payload.full_name || username);
    const active = payload.active === 0 ? 0 : 1;
    const mustChange = payload.must_change_password ? 1 : 0;
    const storeId = getActiveStoreId();
    if (row) {
      catalog
        .prepare(
          `UPDATE users SET password_hash = ?, full_name = ?, role = ?, active = ?,
           must_change_password = ?, supplier_id = ? WHERE id = ?`
        )
        .run(passwordHash, fullName, role, active, mustChange, supplierId, row.id);
    } else {
      const cols = catalog.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
      const hasStoreId = cols.some((c) => c.name === 'store_id');
      if (hasStoreId) {
        catalog
          .prepare(
            `INSERT INTO users (username, password_hash, full_name, role, supplier_id, must_change_password, active, store_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(username, passwordHash, fullName, role, supplierId, mustChange, active, storeId);
      } else {
        catalog
          .prepare(
            `INSERT INTO users (username, password_hash, full_name, role, supplier_id, must_change_password, active)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(username, passwordHash, fullName, role, supplierId, mustChange, active);
      }
    }
    return 'applied';
  } catch {
    return 'skipped';
  }
}

function applySupplierUpsert(db: Db, payload: Row): Outcome {
  const name = String(payload.name || '').trim();
  if (!name) return 'skipped';
  const existing = db
    .prepare(`SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`)
    .get(name) as { id: number } | undefined;
  const phone = String(payload.phone || '');
  const email = String(payload.email || '');
  const gstin = String(payload.gstin || '');
  const address = String(payload.address || '');
  if (existing) {
    db.prepare(`UPDATE suppliers SET phone = ?, email = ?, gstin = ?, address = ? WHERE id = ?`).run(
      phone,
      email,
      gstin,
      address,
      existing.id
    );
  } else {
    db.prepare(`INSERT INTO suppliers (name, phone, email, gstin, address) VALUES (?, ?, ?, ?, ?)`).run(
      name,
      phone,
      email,
      gstin,
      address
    );
  }
  return 'applied';
}

function applyMedicineUpsert(db: Db, payload: Row): Outcome {
  const name = String(payload.name || '').trim();
  if (!name) return 'skipped';
  const existing = db
    .prepare(`SELECT id FROM medicines WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`)
    .get(name) as { id: number } | undefined;
  const fields = {
    generic_name: String(payload.generic_name || ''),
    manufacturer: String(payload.manufacturer || ''),
    category: String(payload.category || ''),
    hsn: String(payload.hsn || ''),
    barcode: String(payload.barcode || ''),
    unit: String(payload.unit || 'strip'),
    reorder_level: Number(payload.reorder_level) || 0,
    active: payload.active === 0 ? 0 : 1,
  };
  if (existing) {
    db.prepare(
      `UPDATE medicines SET generic_name = ?, manufacturer = ?, category = ?, hsn = ?, barcode = ?,
       unit = ?, reorder_level = ?, active = ? WHERE id = ?`
    ).run(
      fields.generic_name,
      fields.manufacturer,
      fields.category,
      fields.hsn,
      fields.barcode,
      fields.unit,
      fields.reorder_level,
      fields.active,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO medicines
         (name, generic_name, manufacturer, category, hsn, barcode, unit, reorder_level, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      name,
      fields.generic_name,
      fields.manufacturer,
      fields.category,
      fields.hsn,
      fields.barcode,
      fields.unit,
      fields.reorder_level,
      fields.active
    );
  }
  return 'applied';
}

function applyCustomerUpsert(db: Db, payload: Row): Outcome {
  const name = String(payload.name || '').trim();
  if (!name) return 'skipped';
  const phone = payload.phone ? String(payload.phone) : null;
  const existing = phone
    ? (db
        .prepare(
          `SELECT id FROM customers WHERE lower(trim(name)) = lower(trim(?)) AND ifnull(phone,'') = ? LIMIT 1`
        )
        .get(name, phone) as { id: number } | undefined)
    : (db
        .prepare(`SELECT id FROM customers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`)
        .get(name) as { id: number } | undefined);
  const email = String(payload.email || '');
  const address = String(payload.address || '');
  if (existing) {
    db.prepare(`UPDATE customers SET phone = ?, email = ?, address = ? WHERE id = ?`).run(
      phone,
      email,
      address,
      existing.id
    );
  } else {
    db.prepare(`INSERT INTO customers (name, phone, email, address) VALUES (?, ?, ?, ?)`).run(
      name,
      phone,
      email,
      address
    );
  }
  return 'applied';
}

function applyBatchUpsert(db: Db, payload: Row): Outcome {
  const batchNo = String(payload.batch_no || '').trim();
  const medicineName = String(payload.medicine_name || '').trim();
  if (!batchNo || !medicineName) return 'skipped';
  let medicine = db
    .prepare(`SELECT id FROM medicines WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`)
    .get(medicineName) as { id: number } | undefined;
  if (!medicine) {
    const info = db.prepare(`INSERT INTO medicines (name, active) VALUES (?, 1)`).run(medicineName);
    medicine = { id: Number(info.lastInsertRowid) };
  }
  let supplierId: number | null = null;
  const supplierName = payload.supplier_name ? String(payload.supplier_name).trim() : '';
  if (supplierName) {
    const s = db
      .prepare(`SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`)
      .get(supplierName) as { id: number } | undefined;
    if (s) supplierId = s.id;
    else {
      const info = db.prepare(`INSERT INTO suppliers (name) VALUES (?)`).run(supplierName);
      supplierId = Number(info.lastInsertRowid);
    }
  }
  const existing = db
    .prepare(
      `SELECT id FROM batches WHERE medicine_id = ? AND lower(trim(batch_no)) = lower(trim(?)) LIMIT 1`
    )
    .get(medicine.id, batchNo) as { id: number } | undefined;
  const expiry = payload.expiry_date ? String(payload.expiry_date) : new Date().toISOString().slice(0, 10);
  const mrp = Number(payload.mrp) || 0;
  const rate = Number(payload.purchase_price ?? payload.purchase_rate) || 0;
  const qty = Number(payload.qty) || 0;
  if (existing) {
    db.prepare(
      `UPDATE batches SET expiry_date = ?, mrp = ?, purchase_price = ?, qty = ?, supplier_id = ? WHERE id = ?`
    ).run(expiry, mrp, rate, qty, supplierId, existing.id);
  } else {
    db.prepare(
      `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(medicine.id, batchNo, expiry, mrp, rate, qty, supplierId);
  }
  return 'applied';
}

function applyChange(db: Db, changeType: string, payload: Row): Outcome {
  if (changeType === 'sale.create') return applySaleCreate(db, payload);
  if (changeType === 'sale.void') return applySaleVoid(db, payload);
  if (changeType === 'user.upsert') return applyUserUpsert(db, payload);
  if (changeType === 'supplier.upsert') return applySupplierUpsert(db, payload);
  if (changeType === 'medicine.upsert') return applyMedicineUpsert(db, payload);
  if (changeType === 'customer.upsert') return applyCustomerUpsert(db, payload);
  if (changeType === 'batch.upsert') return applyBatchUpsert(db, payload);
  return 'skipped';
}

/** Replay inbox rows that this device did not create. Unmatched batches stay unapplied. */
export function applyPendingInbox() {
  const db = getLocalDb();
  const rows = db
    .prepare(`SELECT id, change_type, payload FROM sync_inbox WHERE applied = 0 ORDER BY cursor_id ASC`)
    .all() as Array<{ id: number; change_type: string; payload: string }>;
  const mark = db.prepare(`UPDATE sync_inbox SET applied = 1 WHERE id = ?`);
  for (const row of rows) {
    let payload: Row = {};
    try {
      payload = JSON.parse(row.payload) as Row;
    } catch {
      mark.run(row.id);
      continue;
    }
    try {
      const outcome = applyChange(db, row.change_type, payload);
      if (outcome !== 'pending') mark.run(row.id);
    } catch {
      const exists = db
        .prepare(`SELECT id FROM sales WHERE invoice_no = ?`)
        .get(String(payload.invoice_no || ''));
      if (exists) mark.run(row.id);
    }
  }
}
