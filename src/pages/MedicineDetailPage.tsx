import { FormEvent, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAppBase } from '../lib/paths';
import Modal, { useFormState } from '../components/Modal';

type Batch = {
  id: number;
  batch_no: string;
  expiry_date: string;
  mrp: number;
  purchase_price: number;
  qty: number;
  status?: string;
};

type LedgerRow = {
  id: number;
  movement_type: string;
  qty_delta: number;
  qty_after?: number;
  batch_no?: string;
  reason?: string;
  actor_name?: string;
  occurred_at: string;
};

export default function MedicineDetailPage() {
  const { id } = useParams();
  const base = useAppBase();
  const { user } = useAuth();
  const [medicine, setMedicine] = useState<Record<string, unknown> | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [stock, setStock] = useState(0);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [open, setOpen] = useState(false);
  const [adjusting, setAdjusting] = useState<Batch | null>(null);
  const { form, set, setForm } = useFormState({
    batch_no: '',
    expiry_date: '',
    mrp: 0,
    purchase_price: 0,
    qty: 0,
  });
  const [adj, setAdj] = useState({ qty: 0, reason: '', status: 'ok' });

  const load = async () => {
    const data = await api<{ medicine: Record<string, unknown>; batches: Batch[]; stock: number }>(
      'medicines:get',
      Number(id)
    );
    setMedicine(data.medicine);
    setBatches(data.batches);
    setStock(data.stock);
    setLedger(
      await api<LedgerRow[]>('stockLedger:list', { medicine_id: Number(id), limit: 40 })
    );
  };

  useEffect(() => {
    load();
  }, [id]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await api('batches:upsert', {
      medicine_id: Number(id),
      ...form,
      mrp: Number(form.mrp),
      purchase_price: Number(form.purchase_price),
      qty: Number(form.qty),
    });
    setOpen(false);
    setForm({ batch_no: '', expiry_date: '', mrp: 0, purchase_price: 0, qty: 0 });
    load();
  };

  const onAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjusting) return;
    const res = await api<{ ok: boolean; error?: string }>('batches:adjustQty', {
      id: adjusting.id,
      qty: Number(adj.qty),
      reason: adj.reason,
      status: adj.status as 'ok' | 'quarantined' | 'recalled',
    });
    if (!res.ok) {
      alert(res.error || 'Adjust failed');
      return;
    }
    setAdjusting(null);
    load();
  };

  if (!medicine) return <div>Loading…</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to={`${base}/medicines`} className="muted">
            ← Medicines
          </Link>
          <h2>{String(medicine.name)}</h2>
          <p>
            Stock: {stock} {String(medicine.unit || '')} · Reorder at {String(medicine.reorder_level)}
          </p>
        </div>
        {user?.role === 'admin' && (
          <button className="btn" onClick={() => setOpen(true)}>
            Add / update batch
          </button>
        )}
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Batch</th>
              <th>Expiry</th>
              <th>Status</th>
              <th>MRP</th>
              <th>Purchase</th>
              <th>Qty</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {batches.map((b) => {
              const expired = b.expiry_date < new Date().toISOString().slice(0, 10);
              const status = b.status || 'ok';
              return (
                <tr key={b.id}>
                  <td>{b.batch_no}</td>
                  <td>
                    {b.expiry_date}{' '}
                    {expired && <span className="badge danger">Expired</span>}
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        status === 'ok' ? 'ok' : status === 'quarantined' ? 'warn' : 'danger'
                      }`}
                    >
                      {status}
                    </span>
                  </td>
                  <td>{formatMoney(b.mrp)}</td>
                  <td>{formatMoney(b.purchase_price)}</td>
                  <td>{b.qty}</td>
                  <td>
                    {user?.role === 'admin' && (
                      <button
                        className="btn secondary"
                        type="button"
                        onClick={() => {
                          setAdjusting(b);
                          setAdj({ qty: b.qty, reason: '', status: status || 'ok' });
                        }}
                      >
                        Adjust
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {batches.length === 0 && (
              <tr>
                <td colSpan={7} className="empty">
                  No batches yet — add via purchase or manually
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="card table-wrap">
        <h3>Stock ledger</h3>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Type</th>
              <th>Batch</th>
              <th>Δ Qty</th>
              <th>After</th>
              <th>By</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {ledger.map((l) => (
              <tr key={l.id}>
                <td>{l.occurred_at}</td>
                <td>{l.movement_type}</td>
                <td>{l.batch_no || '—'}</td>
                <td>{l.qty_delta > 0 ? `+${l.qty_delta}` : l.qty_delta}</td>
                <td>{l.qty_after ?? '—'}</td>
                <td>{l.actor_name || '—'}</td>
                <td>{l.reason || '—'}</td>
              </tr>
            ))}
            {ledger.length === 0 && (
              <tr>
                <td colSpan={7} className="empty">
                  No movements yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <Modal title="Batch stock" onClose={() => setOpen(false)}>
          <form onSubmit={onSubmit}>
            <div className="grid grid-2">
              <div className="field">
                <label>Batch no</label>
                <input value={String(form.batch_no)} onChange={(e) => set('batch_no', e.target.value)} required />
              </div>
              <div className="field">
                <label>Expiry</label>
                <input
                  type="date"
                  value={String(form.expiry_date)}
                  onChange={(e) => set('expiry_date', e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>MRP</label>
                <input
                  type="number"
                  step="0.01"
                  value={Number(form.mrp)}
                  onChange={(e) => set('mrp', Number(e.target.value))}
                  required
                />
              </div>
              <div className="field">
                <label>Purchase price</label>
                <input
                  type="number"
                  step="0.01"
                  value={Number(form.purchase_price)}
                  onChange={(e) => set('purchase_price', Number(e.target.value))}
                  required
                />
              </div>
              <div className="field">
                <label>Quantity (absolute)</label>
                <input
                  type="number"
                  min={0}
                  value={Number(form.qty)}
                  onChange={(e) => set('qty', Number(e.target.value))}
                  required
                />
              </div>
            </div>
            <p className="muted">If batch exists, quantity and prices are overwritten.</p>
            <button className="btn" type="submit">
              Save batch
            </button>
          </form>
        </Modal>
      )}

      {adjusting && (
        <Modal title={`Adjust ${adjusting.batch_no}`} onClose={() => setAdjusting(null)}>
          <form onSubmit={onAdjust}>
            <div className="field">
              <label>New quantity</label>
              <input
                type="number"
                min={0}
                value={adj.qty}
                onChange={(e) => setAdj({ ...adj, qty: Number(e.target.value) })}
                required
              />
            </div>
            <div className="field">
              <label>Status</label>
              <select value={adj.status} onChange={(e) => setAdj({ ...adj, status: e.target.value })}>
                <option value="ok">OK (sellable)</option>
                <option value="quarantined">Quarantined</option>
                <option value="recalled">Recalled</option>
              </select>
            </div>
            <div className="field">
              <label>Reason</label>
              <input
                value={adj.reason}
                onChange={(e) => setAdj({ ...adj, reason: e.target.value })}
                required={adj.qty !== adjusting.qty}
                placeholder="Cycle count / damage / correction…"
              />
            </div>
            <button className="btn" type="submit">
              Save adjustment
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
