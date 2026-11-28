import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../../lib/api';

type Store = { id: number; name: string; code: string };
type Row = {
  id: number;
  store_id: number;
  store_name: string;
  store_code: string;
  amount: number;
  method: string;
  reference: string;
  notes: string;
  created_at: string;
};

export default function PlatformRechargesPage() {
  const [stores, setStores] = useState<Store[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [form, setForm] = useState({
    store_id: 0,
    amount: 0,
    method: 'upi',
    reference: '',
    notes: '',
    extend_days: 30,
  });
  const [msg, setMsg] = useState('');

  const load = async () => {
    setStores(await api<Store[]>('platform:stores:list'));
    setRows(await api<Row[]>('platform:recharges:list'));
  };

  useEffect(() => {
    load();
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ ok: boolean; error?: string; invoice_no?: string }>(
      'platform:recharges:create',
      form
    );
    if (!res.ok) {
      setMsg(res.error || 'Failed');
      return;
    }
    setMsg(
      res.invoice_no
        ? `Recharge saved · billing invoice ${res.invoice_no} created`
        : 'Recharge recorded'
    );
    setForm({ store_id: 0, amount: 0, method: 'upi', reference: '', notes: '', extend_days: 30 });
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Recharges</h2>
          <p>Top up store credits and optionally extend subscription</p>
        </div>
      </div>
      {msg && <div className="badge ok">{msg}</div>}

      <form className="card" onSubmit={onSubmit}>
        <h3>Record recharge</h3>
        <div className="grid grid-3">
          <div className="field">
            <label>Store</label>
            <select
              value={form.store_id}
              onChange={(e) => setForm({ ...form, store_id: Number(e.target.value) })}
              required
            >
              <option value={0}>Select…</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Amount ₹</label>
            <input
              type="number"
              min={1}
              step="0.01"
              value={form.amount || ''}
              onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
              required
            />
          </div>
          <div className="field">
            <label>Method</label>
            <select
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
            >
              <option value="upi">UPI</option>
              <option value="cash">Cash</option>
              <option value="bank">Bank transfer</option>
              <option value="card">Card</option>
            </select>
          </div>
          <div className="field">
            <label>Reference</label>
            <input
              value={form.reference}
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
              placeholder="UTR / receipt no"
            />
          </div>
          <div className="field">
            <label>Extend plan (days)</label>
            <input
              type="number"
              min={0}
              value={form.extend_days}
              onChange={(e) => setForm({ ...form, extend_days: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Notes</label>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
        <button className="btn" type="submit">
          Save recharge
        </button>
      </form>

      <div className="card">
        <h3>Recent recharges</h3>
        {rows.length === 0 ? (
          <div className="empty-state">
            <strong>No recharges yet</strong>
            <span>Record a payment when a store tops up.</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Store</th>
                  <th>Amount</th>
                  <th>Method</th>
                  <th>Reference</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.created_at}</td>
                    <td>
                      {r.store_code} · {r.store_name}
                    </td>
                    <td>{formatMoney(r.amount)}</td>
                    <td>{r.method}</td>
                    <td>{r.reference || '—'}</td>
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
