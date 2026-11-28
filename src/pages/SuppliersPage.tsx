import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';
import { useAppBase } from '../lib/paths';
import Modal, { useFormState } from '../components/Modal';

type Supplier = {
  id: number;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  gstin?: string;
  balance: number;
};

const empty = { name: '', phone: '', email: '', address: '', gstin: '' };

export default function SuppliersPage() {
  const base = useAppBase();
  const [rows, setRows] = useState<Supplier[]>([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [paying, setPaying] = useState<Supplier | null>(null);
  const { form, set, setForm } = useFormState(empty);
  const [payForm, setPayForm] = useState({
    amount: 0,
    payment_date: new Date().toISOString().slice(0, 10),
    method: 'cash',
    notes: '',
  });

  const load = async (q = search) => {
    setRows(await api<Supplier[]>('suppliers:list', { search: q }));
  };

  useEffect(() => {
    load();
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (editing) await api('suppliers:update', { id: editing.id, ...form });
    else await api('suppliers:create', form);
    setOpen(false);
    load();
  };

  const onPay = async (e: FormEvent) => {
    e.preventDefault();
    if (!paying) return;
    await api('supplierPayments:create', {
      supplier_id: paying.id,
      ...payForm,
      amount: Number(payForm.amount),
    });
    setPayOpen(false);
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Suppliers</h2>
          <p>Vendor directory and outstanding balances</p>
        </div>
        <div className="btn-row">
          <label className="btn secondary" style={{ cursor: 'pointer' }}>
            Import CSV
            <input
              type="file"
              accept=".csv,text/csv"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const text = await file.text();
                const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                if (lines.length < 2) return;
                const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
                const idx = (n: string) => headers.indexOf(n);
                const rows = lines.slice(1).map((line) => {
                  const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
                  return {
                    name: cols[idx('name')] || cols[0] || '',
                    phone: idx('phone') >= 0 ? cols[idx('phone')] : '',
                    email: idx('email') >= 0 ? cols[idx('email')] : '',
                    address: idx('address') >= 0 ? cols[idx('address')] : '',
                    gstin: idx('gstin') >= 0 ? cols[idx('gstin')] : '',
                  };
                });
                const res = await api<{ ok: boolean; created?: number; skipped?: number; error?: string }>(
                  'suppliers:importCsv',
                  { rows }
                );
                alert(
                  res.ok
                    ? `Created ${res.created}, skipped ${res.skipped}`
                    : res.error || 'Import failed'
                );
                load();
                e.target.value = '';
              }}
            />
          </label>
          <button
            className="btn"
            onClick={() => {
              setEditing(null);
              setForm(empty);
              setOpen(true);
            }}
          >
            Add supplier
          </button>
        </div>
      </div>

      <div className="search-bar">
        <input
          placeholder="Search suppliers…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load(search)}
        />
        <button className="btn secondary" onClick={() => load(search)}>
          Search
        </button>
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Phone</th>
              <th>GSTIN</th>
              <th>Balance</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>
                  {s.name}
                  {s.address && <div className="muted">{s.address}</div>}
                </td>
                <td>{s.phone || '—'}</td>
                <td>{s.gstin || '—'}</td>
                <td>
                  {formatMoney(s.balance)}
                  {s.balance > 0 && <span className="badge warn" style={{ marginLeft: 6 }}>Due</span>}
                </td>
                <td>
                  <div className="btn-row">
                    <Link className="btn" to={`${base}/chat?supplier=${s.id}`}>
                      Open chat
                    </Link>
                    <button
                      className="btn secondary"
                      onClick={() => {
                        setEditing(s);
                        setForm({
                          name: s.name,
                          phone: s.phone || '',
                          email: s.email || '',
                          address: s.address || '',
                          gstin: s.gstin || '',
                        });
                        setOpen(true);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        setPaying(s);
                        setPayForm({
                          amount: s.balance,
                          payment_date: new Date().toISOString().slice(0, 10),
                          method: 'cash',
                          notes: '',
                        });
                        setPayOpen(true);
                      }}
                    >
                      Pay
                    </button>
                    <button
                      className="btn danger"
                      onClick={async () => {
                        if (confirm('Deactivate supplier?')) {
                          await api('suppliers:deactivate', s.id);
                          load();
                        }
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && (
        <Modal title={editing ? 'Edit supplier' : 'Add supplier'} onClose={() => setOpen(false)}>
          <form onSubmit={onSubmit}>
            <div className="grid grid-2">
              <div className="field">
                <label>Name</label>
                <input value={String(form.name)} onChange={(e) => set('name', e.target.value)} required />
              </div>
              <div className="field">
                <label>Phone</label>
                <input value={String(form.phone)} onChange={(e) => set('phone', e.target.value)} />
              </div>
              <div className="field">
                <label>Email</label>
                <input value={String(form.email)} onChange={(e) => set('email', e.target.value)} />
              </div>
              <div className="field">
                <label>GSTIN</label>
                <input value={String(form.gstin)} onChange={(e) => set('gstin', e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label>Address</label>
              <textarea value={String(form.address)} onChange={(e) => set('address', e.target.value)} />
            </div>
            <button className="btn" type="submit">
              Save
            </button>
          </form>
        </Modal>
      )}

      {payOpen && paying && (
        <Modal title={`Payment — ${paying.name}`} onClose={() => setPayOpen(false)}>
          <form onSubmit={onPay}>
            <div className="field">
              <label>Amount</label>
              <input
                type="number"
                step="0.01"
                min={0.01}
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })}
                required
              />
            </div>
            <div className="grid grid-2">
              <div className="field">
                <label>Date</label>
                <input
                  type="date"
                  value={payForm.payment_date}
                  onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Method</label>
                <select
                  value={payForm.method}
                  onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="bank">Bank</option>
                  <option value="cheque">Cheque</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label>Notes</label>
              <textarea
                value={payForm.notes}
                onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
              />
            </div>
            <button className="btn" type="submit">
              Record payment
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
