import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../lib/api';

type Sale = { id: number; invoice_no: string; sale_date: string; total: number };
type SaleItem = {
  id: number;
  medicine_name: string;
  batch_no: string;
  qty: number;
  line_total: number;
};
type ReturnRow = {
  id: number;
  credit_note_no: string;
  invoice_no: string;
  return_date: string;
  total: number;
};

export default function ReturnsPage() {
  const [sales, setSales] = useState<Sale[]>([]);
  const [returns, setReturns] = useState<ReturnRow[]>([]);
  const [saleId, setSaleId] = useState(0);
  const [items, setItems] = useState<SaleItem[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<number, number>>({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    setSales(await api<Sale[]>('sales:list'));
    setReturns(await api<ReturnRow[]>('returns:list'));
  };

  useEffect(() => {
    load();
  }, []);

  const loadSale = async (id: number) => {
    setSaleId(id);
    setMessage('');
    setError('');
    if (!id) {
      setItems([]);
      return;
    }
    const data = await api<{ items: SaleItem[] }>('sales:get', id);
    setItems(data.items);
    setQtyMap({});
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const payloadItems = Object.entries(qtyMap)
      .map(([sale_item_id, qty]) => ({ sale_item_id: Number(sale_item_id), qty: Number(qty) }))
      .filter((i) => i.qty > 0);
    if (!saleId || payloadItems.length === 0) {
      setError('Select a sale and return quantities');
      return;
    }
    const res = await api<{ ok: boolean; error?: string; credit_note_no?: string }>('returns:create', {
      sale_id: saleId,
      reason,
      items: payloadItems,
    });
    if (!res.ok) {
      setError(res.error || 'Return failed');
      return;
    }
    setMessage(`Return saved as ${res.credit_note_no}`);
    setQtyMap({});
    setReason('');
    load();
    if (saleId) loadSale(saleId);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Sale returns</h2>
          <p>Process returns and restore batch stock</p>
        </div>
      </div>

      <form className="card" onSubmit={onSubmit}>
        {error && <div className="error">{error}</div>}
        {message && <div className="badge ok">{message}</div>}
        <div className="field">
          <label>Select invoice</label>
          <select value={saleId} onChange={(e) => loadSale(Number(e.target.value))}>
            <option value={0}>Choose…</option>
            {sales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.invoice_no} · {s.sale_date} · {formatMoney(s.total)}
              </option>
            ))}
          </select>
        </div>

        {items.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Batch</th>
                  <th>Sold qty</th>
                  <th>Return qty</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.medicine_name}</td>
                    <td>{item.batch_no}</td>
                    <td>{item.qty}</td>
                    <td>
                      <input
                        type="number"
                        min={0}
                        max={item.qty}
                        value={qtyMap[item.id] || 0}
                        style={{ width: 80 }}
                        onChange={(e) =>
                          setQtyMap((m) => ({ ...m, [item.id]: Number(e.target.value) }))
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="field">
          <label>Reason</label>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <button className="btn" type="submit">
          Create credit note
        </button>
      </form>

      <div className="card table-wrap">
        <h3>Recent returns</h3>
        <table>
          <thead>
            <tr>
              <th>Credit note</th>
              <th>Invoice</th>
              <th>Date</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {returns.map((r) => (
              <tr key={r.id}>
                <td>{r.credit_note_no}</td>
                <td>{r.invoice_no}</td>
                <td>{r.return_date}</td>
                <td>{formatMoney(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
