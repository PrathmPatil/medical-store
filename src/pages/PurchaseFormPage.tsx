import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';

type Supplier = { id: number; name: string };
type Medicine = { id: number; name: string };
type Line = {
  medicine_id: number;
  batch_no: string;
  expiry_date: string;
  qty: number;
  free_qty: number;
  purchase_price: number;
  mrp: number;
};

const blankLine = (): Line => ({
  medicine_id: 0,
  batch_no: '',
  expiry_date: '',
  qty: 1,
  free_qty: 0,
  purchase_price: 0,
  mrp: 0,
});

export default function PurchaseFormPage() {
  const navigate = useNavigate();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [supplierId, setSupplierId] = useState(0);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [taxPercent, setTaxPercent] = useState(12);
  const [discount, setDiscount] = useState(0);
  const [paid, setPaid] = useState(0);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Line[]>([blankLine()]);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Supplier[]>('suppliers:list').then((s) => {
      setSuppliers(s);
      if (s[0]) setSupplierId(s[0].id);
    });
    api<Medicine[]>('medicines:list').then(setMedicines);
    api<Record<string, string>>('settings:getAll').then((s) => {
      if (s.tax_percent) setTaxPercent(Number(s.tax_percent));
    });
  }, []);

  const updateItem = (index: number, patch: Partial<Line>) => {
    setItems((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const subtotal = items.reduce((sum, i) => sum + i.qty * i.purchase_price, 0);
  const discountApplied = Math.min(Math.max(0, discount), subtotal);
  const taxable = subtotal - discountApplied;
  const tax = (taxable * taxPercent) / 100;
  const total = taxable + tax;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const valid = items.filter(
      (i) => i.medicine_id && i.batch_no && i.expiry_date && i.qty + i.free_qty > 0
    );
    if (!supplierId || valid.length === 0) {
      setError('Add supplier and at least one valid line item');
      return;
    }
    const res = await api<{ ok: boolean; error?: string }>('purchases:create', {
      supplier_id: supplierId,
      purchase_date: date,
      tax_percent: taxPercent,
      discount: discountApplied,
      paid,
      notes,
      items: valid,
    });
    if (!res.ok) {
      setError(res.error || 'Failed');
      return;
    }
    navigate('/purchases');
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>New purchase</h2>
          <p>Receive stock and update batches</p>
        </div>
      </div>

      <form className="card" onSubmit={onSubmit}>
        {error && <div className="error">{error}</div>}
        <div className="grid grid-3">
          <div className="field">
            <label>Supplier</label>
            <select value={supplierId} onChange={(e) => setSupplierId(Number(e.target.value))} required>
              <option value={0}>Select…</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Date</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Tax %</label>
            <input
              type="number"
              step="0.01"
              value={taxPercent}
              onChange={(e) => setTaxPercent(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Batch</th>
                <th>Expiry</th>
                <th>Qty</th>
                <th>Free</th>
                <th>Purchase</th>
                <th>MRP</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => (
                <tr key={idx}>
                  <td>
                    <select
                      value={item.medicine_id}
                      onChange={(e) => updateItem(idx, { medicine_id: Number(e.target.value) })}
                      required
                    >
                      <option value={0}>Select…</option>
                      {medicines.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      value={item.batch_no}
                      onChange={(e) => updateItem(idx, { batch_no: e.target.value })}
                      required
                    />
                  </td>
                  <td>
                    <input
                      type="date"
                      value={item.expiry_date}
                      onChange={(e) => updateItem(idx, { expiry_date: e.target.value })}
                      required
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      value={item.qty}
                      onChange={(e) => updateItem(idx, { qty: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      value={item.free_qty}
                      onChange={(e) => updateItem(idx, { free_qty: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      value={item.purchase_price}
                      onChange={(e) => updateItem(idx, { purchase_price: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      value={item.mrp}
                      onChange={(e) => updateItem(idx, { mrp: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => setItems((rows) => rows.filter((_, i) => i !== idx))}
                      disabled={items.length === 1}
                    >
                      X
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="btn-row">
          <button type="button" className="btn secondary" onClick={() => setItems((r) => [...r, blankLine()])}>
            Add line
          </button>
        </div>

        <div className="grid grid-3">
          <div className="field">
            <label>Bill discount ₹</label>
            <input
              type="number"
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>Paid now</label>
            <input type="number" step="0.01" value={paid} onChange={(e) => setPaid(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div>
            <div className="muted">Subtotal: {subtotal.toFixed(2)}</div>
            <div className="muted">Discount: {discountApplied.toFixed(2)}</div>
            <div className="muted">Tax: {tax.toFixed(2)}</div>
            <strong>Total: {total.toFixed(2)}</strong>
          </div>
        </div>

        <div className="btn-row">
          <button className="btn" type="submit">
            Save purchase
          </button>
          <button className="btn secondary" type="button" onClick={() => navigate('/purchases')}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
