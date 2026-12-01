import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAppBase } from '../lib/paths';
import Modal, { useFormState } from '../components/Modal';

export default function InvoicePage() {
  const { id } = useParams();
  const { user } = useAuth();
  const base = useAppBase();
  const [data, setData] = useState<{
    sale: Record<string, unknown>;
    items: Array<Record<string, unknown>>;
    settings: Record<string, string>;
  } | null>(null);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [riders, setRiders] = useState<{ id: number; full_name: string }[]>([]);
  const [msg, setMsg] = useState('');
  const { form, set, setForm } = useFormState({
    customer_name: '',
    phone: '',
    address: '',
    notes: '',
    assigned_to: 0,
  });

  useEffect(() => {
    api<{
      sale: Record<string, unknown>;
      items: Array<Record<string, unknown>>;
      settings: Record<string, string>;
    }>('sales:get', Number(id)).then((res) => {
      setData(res);
      setForm({
        customer_name: String(res.sale.customer_name || 'Walk-in'),
        phone: String(res.sale.customer_phone || ''),
        address: String(res.sale.customer_address || ''),
        notes: `Invoice ${String(res.sale.invoice_no)}`,
        assigned_to: 0,
      });
    });
  }, [id]);

  const openDelivery = async () => {
    setMsg('');
    setRiders(await api<{ id: number; full_name: string }[]>('deliveries:riders'));
    setDeliveryOpen(true);
  };

  const placeDelivery = async () => {
    if (!data) return;
    const res = await api<{ ok: boolean; error?: string }>('deliveries:create', {
      kind: 'shop_retail',
      sale_id: Number(data.sale.id),
      customer_id: data.sale.customer_id ? Number(data.sale.customer_id) : null,
      customer_type: 'retail',
      customer_name: form.customer_name,
      phone: form.phone,
      address: form.address,
      notes: form.notes,
      assigned_to: Number(form.assigned_to) || null,
    });
    if (!res.ok) {
      setMsg(res.error || 'Failed to place delivery');
      return;
    }
    setDeliveryOpen(false);
    setMsg('Delivery placed — riders can see it in Delivery Portal');
  };

  if (!data) return <div>Loading…</div>;
  const { sale, items, settings } = data;

  return (
    <div>
      <div className="page-header no-print">
        <div>
          <Link to={`${base}/sales`} className="muted">
            ← Sales
          </Link>
          <h2>Invoice {String(sale.invoice_no)}</h2>
          {msg && <p className="muted">{msg}</p>}
        </div>
        <div className="btn-row">
          <button className="btn" onClick={() => window.print()}>
            Print
          </button>
          <button
            className="btn secondary"
            type="button"
            onClick={async () => {
              const phone = String(sale.customer_phone || '').replace(/\D/g, '');
              const text = encodeURIComponent(
                `Invoice ${String(sale.invoice_no)} · Total ${formatMoney(Number(sale.total || 0))} · MediCare Medical Store`
              );
              const url = phone
                ? `https://wa.me/91${phone.replace(/^91/, '')}?text=${text}`
                : `https://wa.me/?text=${text}`;
              await api('app:openExternal', url);
            }}
          >
            WhatsApp
          </button>
          <button
            className="btn secondary"
            type="button"
            onClick={async () => {
              const phone = String(sale.customer_phone || '').replace(/\D/g, '');
              const body = encodeURIComponent(
                `Invoice ${String(sale.invoice_no)} total ${formatMoney(Number(sale.total || 0))}`
              );
              const url = phone ? `sms:${phone}?body=${body}` : `sms:?body=${body}`;
              await api('app:openExternal', url);
            }}
          >
            SMS
          </button>
          <button className="btn secondary" type="button" onClick={openDelivery}>
            Place delivery
          </button>
          {user?.role === 'admin' && String(sale.status || 'posted') !== 'voided' && (
            <button
              className="btn danger"
              type="button"
              onClick={async () => {
                const reason = window.prompt('Void reason (required)');
                if (!reason?.trim()) return;
                const res = await api<{ ok: boolean; error?: string }>('sales:void', {
                  id: Number(id),
                  reason: reason.trim(),
                });
                if (!res.ok) {
                  setMsg(res.error || 'Void failed');
                  return;
                }
                setMsg('Sale voided — stock restored');
                const refreshed = await api<{
                  sale: Record<string, unknown>;
                  items: Array<Record<string, unknown>>;
                  settings: Record<string, string>;
                }>('sales:get', Number(id));
                setData(refreshed);
              }}
            >
              Void sale
            </button>
          )}
          <Link className="btn secondary" to={`${base}/billing`}>
            New bill
          </Link>
        </div>
      </div>
      {String(sale.status) === 'voided' && (
        <div className="badge danger">
          VOIDED — {String(sale.void_reason || '')}
        </div>
      )}

      <div className="card invoice-print">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
          <div>
            <h2>{settings.shop_name || 'Pharmacy'}</h2>
            <div className="muted">{settings.shop_address}</div>
            <div className="muted">Phone: {settings.shop_phone}</div>
            {settings.shop_gstin && <div className="muted">GSTIN: {settings.shop_gstin}</div>}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div>
              <strong>Invoice:</strong> {String(sale.invoice_no)}
            </div>
            <div>
              <strong>Date:</strong> {String(sale.sale_date)}
            </div>
            <div>
              <strong>Customer:</strong> {String(sale.customer_name || 'Walk-in')}
            </div>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Medicine</th>
                <th>Batch</th>
                <th>Qty</th>
                <th>MRP</th>
                <th>Disc</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => (
                <tr key={Number(item.id)}>
                  <td>{i + 1}</td>
                  <td>{String(item.medicine_name)}</td>
                  <td>{String(item.batch_no)}</td>
                  <td>{Number(item.qty)}</td>
                  <td>{formatMoney(Number(item.mrp))}</td>
                  <td>{formatMoney(Number(item.discount))}</td>
                  <td>{formatMoney(Number(item.line_total))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="invoice-totals">
          <div>Subtotal: {formatMoney(Number(sale.subtotal))}</div>
          <div>Discount: {formatMoney(Number(sale.discount))}</div>
          <div>Tax: {formatMoney(Number(sale.tax_amount))}</div>
          <h3>Total: {formatMoney(Number(sale.total))}</h3>
          <div className="muted">
            Paid {formatMoney(Number(sale.paid))} via {String(sale.payment_method)}
          </div>
        </div>
      </div>

      {deliveryOpen && (
        <Modal title="Place home delivery" onClose={() => setDeliveryOpen(false)}>
          <div className="field">
            <label>Customer name</label>
            <input
              value={String(form.customer_name)}
              onChange={(e) => set('customer_name', e.target.value)}
            />
          </div>
          <div className="field">
            <label>Phone</label>
            <input value={String(form.phone)} onChange={(e) => set('phone', e.target.value)} />
          </div>
          <div className="field">
            <label>Delivery address</label>
            <textarea
              value={String(form.address)}
              onChange={(e) => set('address', e.target.value)}
              required
              placeholder="Required for delivery"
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
          {msg && <div className="error">{msg}</div>}
          <button className="btn" type="button" onClick={placeDelivery}>
            Confirm delivery
          </button>
        </Modal>
      )}
    </div>
  );
}
