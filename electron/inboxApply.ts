import { getLocalDb } from './db';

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

function applyChange(db: Db, changeType: string, payload: Row): Outcome {
  if (changeType === 'sale.create') return applySaleCreate(db, payload);
  if (changeType === 'sale.void') return applySaleVoid(db, payload);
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
