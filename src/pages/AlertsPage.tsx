import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { composePurchaseRequestMessage, mailtoPurchaseRequest } from '../lib/purchaseRequest';
import { canManagePurchases, normalizeRole } from '../lib/roles';
import { useAuth } from '../lib/auth';

type Low = {
  id: number;
  name: string;
  stock: number;
  reorder_level: number;
  unit?: string;
  suggest_qty?: number;
  last_purchase_price?: number | null;
  last_mrp?: number | null;
  last_supplier_id?: number | null;
  last_supplier_name?: string | null;
  last_supplier_phone?: string | null;
  last_supplier_email?: string | null;
};

type Exp = {
  id: number;
  medicine_name: string;
  batch_no: string;
  expiry_date: string;
  qty: number;
  status: string;
};

type Supplier = { id: number; name: string; phone?: string; email?: string };

type LineDraft = {
  selected: boolean;
  qty: number;
  supplier_id: number;
};

export default function AlertsPage() {
  const { user } = useAuth();
  const canReorder = canManagePurchases(user?.role) || normalizeRole(user?.role || '') === 'admin';
  const [low, setLow] = useState<Low[]>([]);
  const [exp, setExp] = useState<Exp[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<number, LineDraft>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [lowRows, expRows] = await Promise.all([
      api<Low[]>('alerts:lowStock'),
      api<Exp[]>('alerts:expiry'),
    ]);
    setLow(lowRows);
    setExp(expRows);
    setDrafts((prev) => {
      const next: Record<number, LineDraft> = {};
      for (const row of lowRows) {
        next[row.id] = prev[row.id] || {
          selected: false,
          qty: Math.max(1, Number(row.suggest_qty) || 1),
          supplier_id: Number(row.last_supplier_id) || 0,
        };
      }
      return next;
    });
    if (canReorder) {
      try {
        setSuppliers(await api<Supplier[]>('suppliers:list'));
      } catch {
        setSuppliers([]);
      }
      try {
        setSettings(await api<Record<string, string>>('settings:getAll'));
      } catch {
        setSettings({});
      }
    }
  };

  useEffect(() => {
    load();
  }, [canReorder]);

  const selected = useMemo(
    () =>
      low
        .filter((row) => drafts[row.id]?.selected)
        .map((row) => ({
          row,
          qty: Math.max(1, Number(drafts[row.id]?.qty) || 1),
          supplier_id: Number(drafts[row.id]?.supplier_id) || 0,
        })),
    [drafts, low]
  );

  const groups = useMemo(() => {
    const map = new Map<number, typeof selected>();
    for (const item of selected) {
      if (!item.supplier_id) continue;
      const list = map.get(item.supplier_id) || [];
      list.push(item);
      map.set(item.supplier_id, list);
    }
    return [...map.entries()];
  }, [selected]);

  const setDraft = (id: number, patch: Partial<LineDraft>) => {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const sendReorder = async (channel: 'whatsapp' | 'email' | 'both') => {
    setMsg('');
    if (!selected.length) {
      setMsg('Select at least one low-stock medicine');
      return;
    }
    if (selected.some((item) => !item.supplier_id)) {
      setMsg('Choose a supplier for every selected medicine');
      return;
    }
    if (!groups.length) {
      setMsg('No supplier groups to send');
      return;
    }

    setBusy(true);
    const notes: string[] = [];
    try {
      const shopName = settings.shop_name || 'PharmaCounter';
      const shopPhone = settings.shop_whatsapp || settings.shop_phone || '';

      for (const [supplierId, items] of groups) {
        const supplier =
          suppliers.find((s) => s.id === supplierId) ||
          ({
            id: supplierId,
            name: items[0]?.row.last_supplier_name || `Supplier #${supplierId}`,
            phone: items[0]?.row.last_supplier_phone || '',
            email: items[0]?.row.last_supplier_email || '',
          } as Supplier);

        const po = await api<{ ok: boolean; error?: string; po_no?: string; id?: number }>(
          'purchaseOrders:create',
          {
            supplier_id: supplierId,
            notes: 'Created from low-stock reorder alert',
            items: items.map((item) => ({
              medicine_id: item.row.id,
              qty_ordered: item.qty,
              purchase_price: Number(item.row.last_purchase_price) || 0,
              mrp: Number(item.row.last_mrp) || 0,
            })),
          }
        );
        if (!po.ok) {
          notes.push(`${supplier.name}: PO failed (${po.error || 'error'})`);
          continue;
        }

        const body = composePurchaseRequestMessage({
          shopName,
          shopPhone,
          supplierName: supplier.name,
          poNo: po.po_no,
          lines: items.map((item) => ({
            medicine_id: item.row.id,
            name: item.row.name,
            qty: item.qty,
            unit: item.row.unit,
          })),
        });

        if (channel === 'whatsapp' || channel === 'both') {
          const wa = await api<{ ok: boolean; url?: string; error?: string }>('chat:whatsappUrl', {
            supplier_id: supplierId,
            body,
          });
          if (wa.ok && wa.url) {
            await api('app:openExternal', wa.url);
            notes.push(`${supplier.name}: PO ${po.po_no} + WhatsApp`);
          } else {
            notes.push(`${supplier.name}: PO ${po.po_no}, WhatsApp failed (${wa.error || 'no phone'})`);
          }
        }

        if (channel === 'email' || channel === 'both') {
          if (supplier.email?.trim()) {
            await api(
              'app:openExternal',
              mailtoPurchaseRequest({
                email: supplier.email.trim(),
                shopName,
                poNo: po.po_no,
                body,
              })
            );
            notes.push(`${supplier.name}: email opened`);
          } else {
            notes.push(`${supplier.name}: email missing`);
          }
        }
      }

      setMsg(notes.join(' · ') || 'Done');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Reorder failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Alerts</h2>
          <p>Low stock reorder to supplier · near-expiry batches</p>
        </div>
      </div>

      {msg && <div className="badge ok">{msg}</div>}

      <div className="grid grid-2">
        <div className="card">
          <div className="page-header" style={{ marginBottom: '0.75rem' }}>
            <h3>Low stock ({low.length})</h3>
            {canReorder && selected.length > 0 && (
              <div className="btn-row">
                <button className="btn" type="button" disabled={busy} onClick={() => sendReorder('whatsapp')}>
                  PO + WhatsApp
                </button>
                <button
                  className="btn secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => sendReorder('email')}
                >
                  PO + Email
                </button>
                <button className="btn ghost" type="button" disabled={busy} onClick={() => sendReorder('both')}>
                  Both
                </button>
              </div>
            )}
          </div>
          {canReorder && (
            <p className="muted compact">
              Select medicines, set qty, confirm supplier, then send. Same-supplier lines become one purchase order.
            </p>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {canReorder && <th></th>}
                  <th>Medicine</th>
                  <th>Stock</th>
                  <th>Reorder at</th>
                  {canReorder && (
                    <>
                      <th>Order qty</th>
                      <th>Supplier</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {low.map((m) => (
                  <tr key={m.id}>
                    {canReorder && (
                      <td>
                        <input
                          type="checkbox"
                          checked={!!drafts[m.id]?.selected}
                          onChange={(e) => setDraft(m.id, { selected: e.target.checked })}
                        />
                      </td>
                    )}
                    <td>
                      <Link to={`/medicines/${m.id}`}>{m.name}</Link>
                      {m.last_supplier_name && (
                        <div className="muted compact">Last: {m.last_supplier_name}</div>
                      )}
                    </td>
                    <td>
                      <span className="badge warn">
                        {m.stock} {m.unit}
                      </span>
                    </td>
                    <td>{m.reorder_level}</td>
                    {canReorder && (
                      <>
                        <td style={{ width: 90 }}>
                          <input
                            type="number"
                            min={1}
                            value={drafts[m.id]?.qty ?? 1}
                            onChange={(e) => setDraft(m.id, { qty: Math.max(1, Number(e.target.value) || 1) })}
                          />
                        </td>
                        <td>
                          <select
                            value={drafts[m.id]?.supplier_id || 0}
                            onChange={(e) => setDraft(m.id, { supplier_id: Number(e.target.value) || 0 })}
                          >
                            <option value={0}>Select supplier…</option>
                            {suppliers.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                {low.length === 0 && (
                  <tr>
                    <td colSpan={canReorder ? 6 : 3} className="empty">
                      No low-stock items
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3>Expiry ({exp.length})</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Batch</th>
                  <th>Expiry</th>
                  <th>Qty</th>
                </tr>
              </thead>
              <tbody>
                {exp.map((b) => (
                  <tr key={b.id}>
                    <td>{b.medicine_name}</td>
                    <td>{b.batch_no}</td>
                    <td>
                      {b.expiry_date}{' '}
                      <span className={`badge ${b.status === 'expired' ? 'danger' : 'warn'}`}>
                        {b.status}
                      </span>
                    </td>
                    <td>{b.qty}</td>
                  </tr>
                ))}
                {exp.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty">
                      No expiry alerts
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
