import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../lib/api';

type PO = {
  id: number;
  po_no: string;
  supplier_name: string;
  status: string;
  expected_date?: string;
};
type Supplier = { id: number; name: string };
type Med = {
  id: number;
  name: string;
  stock?: number;
  reorder_level?: number;
  unit?: string;
};
type Low = {
  id: number;
  name: string;
  stock: number;
  reorder_level: number;
  suggest_qty?: number;
  last_purchase_price?: number | null;
  last_mrp?: number | null;
  unit?: string;
};
type Line = {
  id: number;
  medicine_id: number;
  medicine_name: string;
  qty_ordered: number;
  qty_received: number;
  purchase_price: number;
  mrp: number;
};

const blankLine = () => ({ medicine_id: 0, qty_ordered: 1, purchase_price: 0, mrp: 0 });

export default function PurchaseOrdersPage() {
  const [rows, setRows] = useState<PO[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [meds, setMeds] = useState<Med[]>([]);
  const [low, setLow] = useState<Low[]>([]);
  const [supplierId, setSupplierId] = useState(0);
  const [lines, setLines] = useState([blankLine()]);
  const [msg, setMsg] = useState('');
  const [newMedName, setNewMedName] = useState('');
  const [newMedUnit, setNewMedUnit] = useState('strip');
  const [newMedReorder, setNewMedReorder] = useState(10);
  const [active, setActive] = useState<{ po: PO; lines: Line[] } | null>(null);
  const [recv, setRecv] = useState<
    Record<number, { qty_receive: number; batch_no: string; expiry_date: string }>
  >({});

  const load = async () => {
    setRows(await api<PO[]>('purchaseOrders:list'));
    setSuppliers(await api<Supplier[]>('suppliers:list'));
    setMeds(await api<Med[]>('medicines:list'));
    try {
      setLow(await api<Low[]>('alerts:lowStock'));
    } catch {
      setLow([]);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updateLine = (i: number, patch: Partial<(typeof lines)[0]>) => {
    setLines((prev) => prev.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));
  };

  const addMedicineLine = (medicineId: number, qty = 1, purchasePrice = 0, mrp = 0) => {
    if (!medicineId) return;
    setLines((prev) => {
      const existing = prev.findIndex((row) => row.medicine_id === medicineId);
      if (existing >= 0) {
        return prev.map((row, idx) =>
          idx === existing
            ? {
                ...row,
                qty_ordered: Math.max(1, Number(row.qty_ordered) + qty),
                purchase_price: purchasePrice || row.purchase_price,
                mrp: mrp || row.mrp,
              }
            : row
        );
      }
      const empty = prev.findIndex((row) => !row.medicine_id);
      const nextLine = {
        medicine_id: medicineId,
        qty_ordered: Math.max(1, qty),
        purchase_price: purchasePrice,
        mrp,
      };
      if (empty >= 0) {
        return prev.map((row, idx) => (idx === empty ? nextLine : row));
      }
      return [...prev, nextLine];
    });
  };

  const addLowStock = () => {
    if (!low.length) {
      setMsg('No low-stock medicines to add');
      return;
    }
    for (const row of low) {
      addMedicineLine(
        row.id,
        Math.max(1, Number(row.suggest_qty) || 1),
        Number(row.last_purchase_price) || 0,
        Number(row.last_mrp) || 0
      );
    }
    setMsg(`Added ${low.length} low-stock medicine(s) to this PO`);
  };

  const createNewMedicine = async () => {
    const name = newMedName.trim();
    if (!name) {
      setMsg('Enter a medicine name');
      return;
    }
    const res = await api<{ ok: boolean; id?: number; error?: string }>('medicines:create', {
      name,
      unit: newMedUnit.trim() || 'strip',
      reorder_level: Number(newMedReorder) || 10,
    });
    if (!res.ok || !res.id) {
      setMsg(res.error || 'Could not create medicine');
      return;
    }
    const createdId = Number(res.id);
    await load();
    addMedicineLine(createdId, 1, 0, 0);
    setNewMedName('');
    setNewMedUnit('strip');
    setNewMedReorder(10);
    setMsg(`New medicine “${name}” added to this PO`);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    const items = lines.filter((l) => l.medicine_id && l.qty_ordered > 0);
    if (!items.length) {
      setMsg('Add at least one medicine line');
      return;
    }
    const res = await api<{ ok: boolean; error?: string; po_no?: string }>('purchaseOrders:create', {
      supplier_id: supplierId,
      items,
    });
    if (!res.ok) {
      setMsg(res.error || 'Failed');
      return;
    }
    setLines([blankLine()]);
    setSupplierId(0);
    setMsg(`PO ${res.po_no || ''} created`);
    load();
  };

  const open = async (id: number) => {
    const data = await api<{ po: PO; lines: Line[] }>('purchaseOrders:get', id);
    setActive(data);
    const map: typeof recv = {};
    for (const l of data.lines) {
      map[l.id] = {
        qty_receive: Math.max(0, l.qty_ordered - l.qty_received),
        batch_no: '',
        expiry_date: '',
      };
    }
    setRecv(map);
  };

  const receive = async () => {
    if (!active) return;
    const payloadLines = active.lines
      .map((l) => ({
        line_id: l.id,
        qty_receive: Number(recv[l.id]?.qty_receive || 0),
        batch_no: recv[l.id]?.batch_no || '',
        expiry_date: recv[l.id]?.expiry_date || '',
      }))
      .filter((l) => l.qty_receive > 0);
    const res = await api<{ ok: boolean; error?: string }>('purchaseOrders:receive', {
      id: active.po.id,
      lines: payloadLines,
    });
    if (!res.ok) {
      alert(res.error || 'Receive failed');
      return;
    }
    alert('Stock received and purchase posted');
    setActive(null);
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Purchase orders</h2>
          <p>Add low-stock or any/new medicines → order → receive with batch/expiry</p>
        </div>
      </div>

      {msg && <div className="badge ok">{msg}</div>}

      <form className="card" onSubmit={create}>
        <h3>New PO</h3>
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

        <div className="btn-row" style={{ marginBottom: '0.75rem' }}>
          <button type="button" className="btn secondary" onClick={addLowStock}>
            Add all low-stock medicines ({low.length})
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => setLines((rows) => [...rows, blankLine()])}
          >
            Add blank line
          </button>
        </div>

        <div className="line-list">
          {lines.map((l, i) => (
            <div className="line-row" key={i}>
              <div className="field line-medicine">
                <label>Medicine</label>
                <select
                  value={l.medicine_id}
                  onChange={(e) => updateLine(i, { medicine_id: Number(e.target.value) })}
                  required
                >
                  <option value={0}>Select medicine…</option>
                  {meds.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {typeof m.stock === 'number' ? ` · stock ${m.stock}` : ''}
                      {typeof m.reorder_level === 'number' ? ` · reorder ${m.reorder_level}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field line-qty">
                <label>Qty</label>
                <input
                  type="number"
                  min={1}
                  value={l.qty_ordered}
                  onChange={(e) => updateLine(i, { qty_ordered: Number(e.target.value) })}
                />
              </div>
              <div className="field line-cost">
                <label>Cost</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={l.purchase_price}
                  onChange={(e) => updateLine(i, { purchase_price: Number(e.target.value) })}
                />
              </div>
              <div className="field line-mrp">
                <label>MRP</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={l.mrp}
                  onChange={(e) => updateLine(i, { mrp: Number(e.target.value) })}
                />
              </div>
              {lines.length > 1 && (
                <div className="field line-action">
                  <label>&nbsp;</label>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => setLines((rows) => rows.filter((_, idx) => idx !== i))}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="card" style={{ marginTop: '0.75rem', background: '#f7fbf9' }}>
          <h3>Or create a new medicine into this PO</h3>
          <div className="grid grid-3">
            <div className="field">
              <label>Name</label>
              <input
                value={newMedName}
                onChange={(e) => setNewMedName(e.target.value)}
                placeholder="e.g. Dolo 650"
              />
            </div>
            <div className="field">
              <label>Unit</label>
              <input value={newMedUnit} onChange={(e) => setNewMedUnit(e.target.value)} placeholder="strip" />
            </div>
            <div className="field">
              <label>Reorder level</label>
              <input
                type="number"
                min={0}
                value={newMedReorder}
                onChange={(e) => setNewMedReorder(Number(e.target.value) || 0)}
              />
            </div>
          </div>
          <button type="button" className="btn secondary" onClick={createNewMedicine}>
            Create medicine + add to PO
          </button>
        </div>

        <div className="btn-row" style={{ marginTop: '0.75rem' }}>
          <button className="btn" type="submit">
            Create PO
          </button>
        </div>
      </form>

      <div className="card">
        <h3>Orders</h3>
        {rows.length === 0 ? (
          <div className="empty-state">
            <strong>No purchase orders yet</strong>
            <span>Create a PO above, then open it to receive stock.</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>PO</th>
                  <th>Supplier</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.po_no}</strong>
                    </td>
                    <td>{r.supplier_name}</td>
                    <td>
                      <span
                        className={`badge ${
                          r.status === 'received' || r.status === 'closed' ? 'ok' : 'warn'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td>
                      <button className="btn secondary" type="button" onClick={() => open(r.id)}>
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {active && (
        <div className="card">
          <div className="page-header">
            <div>
              <h3>
                Receive {active.po.po_no} · {active.po.supplier_name}
              </h3>
              <p className="muted">Enter batch / expiry for each received line</p>
            </div>
            <button className="btn ghost" type="button" onClick={() => setActive(null)}>
              Close
            </button>
          </div>
          <div className="line-list">
            {active.lines.map((l) => (
              <div className="line-row" key={l.id}>
                <div className="field line-medicine">
                  <label>Medicine</label>
                  <strong>{l.medicine_name}</strong>
                  <div className="muted compact">
                    Ordered {l.qty_ordered} · Received {l.qty_received} · {formatMoney(l.purchase_price)}
                  </div>
                </div>
                <div className="field line-qty">
                  <label>Receive qty</label>
                  <input
                    type="number"
                    min={0}
                    value={recv[l.id]?.qty_receive ?? 0}
                    onChange={(e) =>
                      setRecv((prev) => ({
                        ...prev,
                        [l.id]: { ...prev[l.id], qty_receive: Number(e.target.value) },
                      }))
                    }
                  />
                </div>
                <div className="field">
                  <label>Batch</label>
                  <input
                    value={recv[l.id]?.batch_no || ''}
                    onChange={(e) =>
                      setRecv((prev) => ({
                        ...prev,
                        [l.id]: { ...prev[l.id], batch_no: e.target.value },
                      }))
                    }
                  />
                </div>
                <div className="field">
                  <label>Expiry</label>
                  <input
                    type="date"
                    value={recv[l.id]?.expiry_date || ''}
                    onChange={(e) =>
                      setRecv((prev) => ({
                        ...prev,
                        [l.id]: { ...prev[l.id], expiry_date: e.target.value },
                      }))
                    }
                  />
                </div>
              </div>
            ))}
          </div>
          <button className="btn" type="button" onClick={receive}>
            Post receipt to stock
          </button>
        </div>
      )}
    </div>
  );
}
