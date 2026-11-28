import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../../lib/api';

type Store = { id: number; name: string; code: string };
type Row = {
  id: number;
  invoice_no: string;
  store_name: string;
  store_code: string;
  amount: number;
  period_label: string;
  status: string;
  paid_at: string | null;
  created_at: string;
};

export default function PlatformBillingPage() {
  const [stores, setStores] = useState<Store[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [form, setForm] = useState({
    store_id: 0,
    amount: 0,
    period_label: '',
    status: 'paid',
    notes: '',
  });
  const [msg, setMsg] = useState('');

  const load = async () => {
    setStores(await api<Store[]>('platform:stores:list'));
    setRows(await api<Row[]>('platform:billing:list'));
  };

  useEffect(() => {
    load();
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ ok: boolean; error?: string; invoice_no?: string }>(
      'platform:billing:create',
      form
    );
    if (!res.ok) {
      setMsg(res.error || 'Failed');
      return;
    }
    setMsg(`Invoice ${res.invoice_no} created`);
    setForm({ store_id: 0, amount: 0, period_label: '', status: 'paid', notes: '' });
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Billing</h2>
          <p>Invoices from recharges and manual subscription bills</p>
        </div>
      </div>
      {msg && <div className="badge ok">{msg}</div>}

      <form className="card" onSubmit={onSubmit}>
        <h3>Create invoice</h3>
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
            <label>Period</label>
            <input
              value={form.period_label}
              onChange={(e) => setForm({ ...form, period_label: e.target.value })}
              placeholder="Nov 2026"
            />
          </div>
          <div className="field">
            <label>Status</label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
            >
              <option value="paid">Paid</option>
              <option value="due">Due</option>
              <option value="void">Void</option>
            </select>
          </div>
          <div className="field">
            <label>Notes</label>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
        <button className="btn" type="submit">
          Create invoice
        </button>
      </form>

      <div className="card">
        <h3>Invoices</h3>
        {rows.length === 0 ? (
          <div className="empty-state">
            <strong>No invoices yet</strong>
            <span>Record a recharge (auto-creates a paid invoice) or create one manually here.</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Store</th>
                  <th>Period</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.invoice_no}</td>
                    <td>
                      {r.store_code} · {r.store_name}
                    </td>
                    <td>{r.period_label || '—'}</td>
                    <td>{formatMoney(r.amount)}</td>
                    <td>
                      <span className={`badge ${r.status === 'paid' ? 'ok' : 'warn'}`}>
                        {r.status}
                      </span>
                    </td>
                    <td>{r.paid_at || r.created_at}</td>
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
