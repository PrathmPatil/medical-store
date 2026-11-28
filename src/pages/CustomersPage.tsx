import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../lib/api';
import Modal, { useFormState } from '../components/Modal';

type Customer = {
  id: number;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
};

type Sale = {
  id: number;
  invoice_no: string;
  sale_date: string;
  total: number;
};

const empty = { name: '', phone: '', email: '', address: '' };

export default function CustomersPage() {
  const [rows, setRows] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [history, setHistory] = useState<Sale[] | null>(null);
  const [historyFor, setHistoryFor] = useState<Customer | null>(null);
  const { form, set, setForm } = useFormState(empty);

  const load = async (q = search) => {
    setRows(await api<Customer[]>('customers:list', { search: q }));
  };

  useEffect(() => {
    load();
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (editing) await api('customers:update', { id: editing.id, ...form });
    else await api('customers:create', form);
    setOpen(false);
    load();
  };

  const showHistory = async (c: Customer) => {
    setHistoryFor(c);
    setHistory(await api<Sale[]>('customers:history', c.id));
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Customers</h2>
          <p>Customer directory and purchase history</p>
        </div>
        <button
          className="btn"
          onClick={() => {
            setEditing(null);
            setForm(empty);
            setOpen(true);
          }}
        >
          Add customer
        </button>
      </div>

      <div className="search-bar">
        <input
          placeholder="Search name or phone…"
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
              <th>Email</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>
                  {c.name}
                  {c.address && <div className="muted">{c.address}</div>}
                </td>
                <td>{c.phone || '—'}</td>
                <td>{c.email || '—'}</td>
                <td>
                  <div className="btn-row">
                    <button className="btn secondary" onClick={() => showHistory(c)}>
                      History
                    </button>
                    <button
                      className="btn secondary"
                      onClick={() => {
                        setEditing(c);
                        setForm({
                          name: c.name,
                          phone: c.phone || '',
                          email: c.email || '',
                          address: c.address || '',
                        });
                        setOpen(true);
                      }}
                    >
                      Edit
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && (
        <Modal title={editing ? 'Edit customer' : 'Add customer'} onClose={() => setOpen(false)}>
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

      {history && historyFor && (
        <Modal title={`History — ${historyFor.name}`} onClose={() => setHistory(null)}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {history.map((s) => (
                  <tr key={s.id}>
                    <td>{s.invoice_no}</td>
                    <td>{s.sale_date}</td>
                    <td>{formatMoney(s.total)}</td>
                  </tr>
                ))}
                {history.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty">
                      No purchases yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </div>
  );
}
