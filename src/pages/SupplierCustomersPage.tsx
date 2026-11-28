import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import Modal, { useFormState } from '../components/Modal';

type Customer = {
  id: number;
  name: string;
  phone?: string;
  address?: string;
  kind: 'loose' | 'store';
  linked_shop_name?: string;
  notes?: string;
};

export default function SupplierCustomersPage() {
  const [rows, setRows] = useState<Customer[]>([]);
  const [open, setOpen] = useState(false);
  const { form, set, setForm } = useFormState({
    name: '',
    phone: '',
    address: '',
    kind: 'loose' as 'loose' | 'store',
    linked_shop_name: '',
    notes: '',
  });

  const load = async () => {
    setRows(await api<Customer[]>('supplierCustomers:list'));
  };

  useEffect(() => {
    load();
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ ok: boolean; error?: string }>('supplierCustomers:create', {
      name: form.name,
      phone: form.phone,
      address: form.address,
      kind: form.kind,
      linked_shop_name: form.linked_shop_name || undefined,
      notes: form.notes || undefined,
    });
    if (!res.ok) {
      alert(res.error || 'Failed');
      return;
    }
    setOpen(false);
    setForm({
      name: '',
      phone: '',
      address: '',
      kind: 'loose',
      linked_shop_name: '',
      notes: '',
    });
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>My customers</h2>
          <p>Loose walk-in customers and medical stores you supply</p>
        </div>
        <button className="btn" onClick={() => setOpen(true)}>
          Add customer
        </button>
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Phone</th>
              <th>Address</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>
                  {c.name}
                  {c.linked_shop_name && <div className="muted">{c.linked_shop_name}</div>}
                </td>
                <td>
                  <span className="badge">{c.kind === 'store' ? 'Medical store' : 'Loose'}</span>
                </td>
                <td>{c.phone || '—'}</td>
                <td>{c.address || '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="empty">
                  No customers yet — add loose customers and medical stores
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <Modal title="Add customer" onClose={() => setOpen(false)}>
          <form onSubmit={create}>
            <div className="field">
              <label>Customer type</label>
              <select
                value={String(form.kind)}
                onChange={(e) => set('kind', e.target.value as 'loose' | 'store')}
              >
                <option value="loose">Loose customer</option>
                <option value="store">Medical store</option>
              </select>
            </div>
            <div className="field">
              <label>Name</label>
              <input
                value={String(form.name)}
                onChange={(e) => set('name', e.target.value)}
                required
              />
            </div>
            {form.kind === 'store' && (
              <div className="field">
                <label>Shop / linked name</label>
                <input
                  value={String(form.linked_shop_name)}
                  onChange={(e) => set('linked_shop_name', e.target.value)}
                />
              </div>
            )}
            <div className="field">
              <label>Phone</label>
              <input value={String(form.phone)} onChange={(e) => set('phone', e.target.value)} />
            </div>
            <div className="field">
              <label>Address</label>
              <textarea
                value={String(form.address)}
                onChange={(e) => set('address', e.target.value)}
              />
            </div>
            <div className="field">
              <label>Notes</label>
              <input value={String(form.notes)} onChange={(e) => set('notes', e.target.value)} />
            </div>
            <button className="btn" type="submit">
              Save
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
