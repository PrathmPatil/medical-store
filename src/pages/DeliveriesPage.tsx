import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import Modal, { useFormState } from '../components/Modal';

type Delivery = {
  id: number;
  kind?: string;
  customer_type?: string;
  customer_name: string;
  phone?: string;
  address: string;
  status: string;
  notes?: string;
  proof_notes?: string;
  failure_reason?: string;
  rider_name?: string;
  assigned_to?: number | null;
  sale_id?: number | null;
};

type Rider = { id: number; full_name: string };
type ShopCustomer = { id: number; name: string; phone?: string; address?: string };
type SupplierCustomer = {
  id: number;
  name: string;
  phone?: string;
  address?: string;
  kind: 'loose' | 'store';
};

export default function DeliveriesPage() {
  const { user } = useAuth();
  const isDelivery = user?.role === 'delivery';
  const isSupplier = user?.role === 'supplier';
  const canCreate = !isDelivery;
  const [rows, setRows] = useState<Delivery[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [shopCustomers, setShopCustomers] = useState<ShopCustomer[]>([]);
  const [supplierCustomers, setSupplierCustomers] = useState<SupplierCustomer[]>([]);
  const [open, setOpen] = useState(false);
  const { form, set, setForm } = useFormState({
    customer_id: 0,
    customer_name: '',
    phone: '',
    address: '',
    notes: '',
    assigned_to: 0,
    customer_type: 'store' as 'retail' | 'store',
  });

  const load = async () => {
    setRows(await api<Delivery[]>('deliveries:list'));
    if (canCreate) setRiders(await api<Rider[]>('deliveries:riders'));
    if (!isDelivery && !isSupplier) {
      setShopCustomers(await api<ShopCustomer[]>('customers:list'));
    }
    if (isSupplier) {
      setSupplierCustomers(await api<SupplierCustomer[]>('supplierCustomers:list'));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const setStatus = async (
    id: number,
    status: string,
    extra?: { proof_notes?: string; failure_reason?: string }
  ) => {
    try {
      const res = await api<{ ok: boolean; error?: string }>('deliveries:updateStatus', {
        id,
        status,
        ...extra,
      });
      if (!res?.ok) {
        alert(res?.error || 'Could not update delivery');
        return;
      }
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not update delivery');
    }
  };

  const markDelivered = async (id: number) => {
    const proof = window.prompt('Proof of delivery note (optional)', '') || '';
    await setStatus(id, 'delivered', { proof_notes: proof || undefined });
  };

  const markFailed = async (id: number) => {
    const reason = window.prompt('Failure reason (required)', '');
    if (!reason?.trim()) return;
    await setStatus(id, 'failed', { failure_reason: reason.trim() });
  };

  const pickShopCustomer = (id: number) => {
    set('customer_id', id);
    const c = shopCustomers.find((x) => x.id === id);
    if (c) {
      set('customer_name', c.name);
      set('phone', c.phone || '');
      set('address', c.address || '');
    }
  };

  const pickSupplierCustomer = (id: number) => {
    set('customer_id', id);
    const c = supplierCustomers.find((x) => x.id === id);
    if (c) {
      set('customer_name', c.name);
      set('phone', c.phone || '');
      set('address', c.address || '');
      set('customer_type', c.kind === 'store' ? 'store' : 'retail');
    }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ ok: boolean; error?: string }>('deliveries:create', {
      kind: isSupplier ? 'supplier_store' : 'shop_retail',
      customer_id: Number(form.customer_id) || null,
      customer_type: isSupplier ? form.customer_type : 'retail',
      customer_name: form.customer_name,
      phone: form.phone,
      address: form.address,
      notes: form.notes,
      assigned_to: Number(form.assigned_to) || null,
    });
    if (!res.ok) {
      alert(res.error || 'Failed');
      return;
    }
    setOpen(false);
    setForm({
      customer_id: 0,
      customer_name: '',
      phone: '',
      address: '',
      notes: '',
      assigned_to: 0,
      customer_type: 'store',
    });
    load();
  };

  const kindLabel = (d: Delivery) => {
    if (d.kind === 'supplier_store') return 'Supplier → store';
    return 'Shop → retail';
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{isDelivery ? 'My deliveries' : isSupplier ? 'Place deliveries' : 'Deliveries'}</h2>
          <p>
            {isDelivery
              ? 'Accept and complete delivery jobs'
              : isSupplier
                ? 'Deliver to loose customers or medical stores'
                : 'Create and assign home deliveries from the shop'}
          </p>
        </div>
        {canCreate && (
          <button className="btn" onClick={() => setOpen(true)}>
            Place delivery
          </button>
        )}
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kind</th>
              <th>Customer</th>
              <th>Address</th>
              <th>Status</th>
              <th>Rider</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <td>
                  <span className="badge">{kindLabel(d)}</span>
                  {d.customer_type && (
                    <div className="muted" style={{ fontSize: '0.75rem' }}>
                      {d.customer_type}
                    </div>
                  )}
                </td>
                <td>
                  {d.customer_name}
                  {d.phone && <div className="muted">{d.phone}</div>}
                  {d.sale_id ? <div className="muted">Sale #{d.sale_id}</div> : null}
                </td>
                <td>{d.address}</td>
                <td>
                  <span
                    className={`badge ${
                      d.status === 'delivered' ? 'ok' : d.status === 'cancelled' ? 'danger' : 'warn'
                    }`}
                  >
                    {d.status}
                  </span>
                </td>
                <td>{d.rider_name || '—'}</td>
                <td>
                  <div className="btn-row">
                    {isDelivery && (d.status === 'pending' || d.status === 'assigned') && (
                      <button className="btn" onClick={() => setStatus(d.id, 'accepted')}>
                        Accept
                      </button>
                    )}
                    {isDelivery && d.status === 'accepted' && (
                      <button className="btn secondary" onClick={() => setStatus(d.id, 'out')}>
                        Out for delivery
                      </button>
                    )}
                    {isDelivery && (d.status === 'out' || d.status === 'picked') && (
                      <>
                        <button className="btn" onClick={() => markDelivered(d.id)}>
                          Delivered
                        </button>
                        <button className="btn danger" onClick={() => markFailed(d.id)}>
                          Failed
                        </button>
                      </>
                    )}
                    {/* legacy: pending → out still works if older rows */}
                    {isDelivery && d.status === 'pending' && (
                      <button className="btn secondary" onClick={() => setStatus(d.id, 'out')}>
                        Start (out)
                      </button>
                    )}
                    {!isDelivery && (d.status === 'pending' || d.status === 'assigned') && (
                      <button className="btn secondary" onClick={() => setStatus(d.id, 'out')}>
                        Mark out
                      </button>
                    )}
                    {!isDelivery &&
                      !['cancelled', 'delivered', 'failed', 'returned'].includes(d.status) && (
                        <button className="btn danger" onClick={() => setStatus(d.id, 'cancelled')}>
                          Cancel
                        </button>
                      )}
                  </div>
                  {(d.proof_notes || d.failure_reason) && (
                    <div className="muted" style={{ fontSize: '0.75rem', marginTop: 4 }}>
                      {d.proof_notes ? `POD: ${d.proof_notes}` : ''}
                      {d.failure_reason ? `Fail: ${d.failure_reason}` : ''}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="empty">
                  No deliveries yet — place a delivery from shop billing or supplier portal
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <Modal title="Place delivery" onClose={() => setOpen(false)}>
          <form onSubmit={create}>
            {!isSupplier && shopCustomers.length > 0 && (
              <div className="field">
                <label>Shop customer (optional)</label>
                <select
                  value={Number(form.customer_id)}
                  onChange={(e) => pickShopCustomer(Number(e.target.value))}
                >
                  <option value={0}>Manual entry</option>
                  {shopCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {isSupplier && (
              <div className="field">
                <label>Your customer</label>
                <select
                  value={Number(form.customer_id)}
                  onChange={(e) => pickSupplierCustomer(Number(e.target.value))}
                >
                  <option value={0}>Manual entry</option>
                  {supplierCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.kind === 'store' ? 'Medical store' : 'Loose'})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="field">
              <label>Customer name</label>
              <input
                value={String(form.customer_name)}
                onChange={(e) => set('customer_name', e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Phone</label>
              <input value={String(form.phone)} onChange={(e) => set('phone', e.target.value)} />
            </div>
            <div className="field">
              <label>Address</label>
              <textarea
                value={String(form.address)}
                onChange={(e) => set('address', e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Assign rider</label>
              <select
                value={Number(form.assigned_to)}
                onChange={(e) => set('assigned_to', Number(e.target.value))}
              >
                <option value={0}>Unassigned</option>
                {riders.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Notes</label>
              <input value={String(form.notes)} onChange={(e) => set('notes', e.target.value)} />
            </div>
            <button className="btn" type="submit">
              Place delivery
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
