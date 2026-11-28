import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../lib/api';

type Row = { id: number; return_no: string; supplier_name: string; total: number; created_at: string };
type Supplier = { id: number; name: string };
type BatchOpt = { id: number; name: string; batch_no: string; qty: number; purchase_price: number };

export default function SupplierReturnsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [batches, setBatches] = useState<BatchOpt[]>([]);
  const [supplierId, setSupplierId] = useState(0);
  const [batchId, setBatchId] = useState(0);
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState('');

  const load = async () => {
    setRows(await api<Row[]>('supplierReturns:list'));
    setSuppliers(await api<Supplier[]>('suppliers:list'));
    const meds = await api<{ id: number; name: string }[]>('medicines:list');
    const opts: BatchOpt[] = [];
    for (const m of meds.slice(0, 60)) {
      const d = await api<{
        batches: { id: number; batch_no: string; qty: number; purchase_price: number }[];
      }>('medicines:get', m.id);
      for (const b of d.batches || []) {
        if (b.qty > 0) {
          opts.push({
            id: b.id,
            name: m.name,
            batch_no: b.batch_no,
            qty: b.qty,
            purchase_price: b.purchase_price,
          });
        }
      }
    }
    setBatches(opts);
  };

  useEffect(() => {
    load();
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ ok: boolean; error?: string }>('supplierReturns:create', {
      supplier_id: supplierId,
      reason,
      items: [{ batch_id: batchId, qty }],
    });
    if (!res.ok) {
      alert(res.error || 'Failed');
      return;
    }
    setQty(1);
    setReason('');
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Supplier returns</h2>
          <p>Return stock to supplier — reduces qty and payable balance</p>
        </div>
      </div>

      <form className="card" onSubmit={create}>
        <div className="grid grid-2">
          <div className="field">
            <label>Supplier</label>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(Number(e.target.value))}
              required
            >
              <option value={0}>Select…</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Batch</label>
            <select value={batchId} onChange={(e) => setBatchId(Number(e.target.value))} required>
              <option value={0}>Select…</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} / {b.batch_no} ({b.qty}) @ {formatMoney(b.purchase_price)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Qty</label>
            <input
              type="number"
              min={1}
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              required
            />
          </div>
          <div className="field">
            <label>Reason</label>
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <button className="btn" type="submit">
          Post supplier return
        </button>
      </form>

      <div className="card">
        <h3>Recent returns</h3>
        {rows.length === 0 ? (
          <div className="empty-state">
            <strong>No supplier returns yet</strong>
            <span>Post a return above when sending stock back to a supplier.</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Return no</th>
                  <th>Supplier</th>
                  <th>Total</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.return_no}</td>
                    <td>{r.supplier_name}</td>
                    <td>{formatMoney(r.total)}</td>
                    <td>{r.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
