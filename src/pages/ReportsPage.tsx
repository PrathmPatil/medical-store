import { useEffect, useState } from 'react';
import { api, formatMoney } from '../lib/api';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export default function ReportsPage() {
  const [trend, setTrend] = useState<{ date: string; total: number }[]>([]);
  const [top, setTop] = useState<{ name: string; qty: number; amount: number }[]>([]);
  const [stock, setStock] = useState<
    { name: string; stock: number; cost_value: number; mrp_value: number }[]
  >([]);
  const [purchases, setPurchases] = useState<
    { invoice_no: string; supplier_name: string; purchase_date: string; total: number }[]
  >([]);
  const [profit, setProfit] = useState<{
    revenue: number;
    cost: number;
    profit: number;
    note?: string;
  } | null>(null);
  const [expiry, setExpiry] = useState<
    {
      medicine_name: string;
      batch_no: string;
      expiry_date: string;
      qty: number;
      cost_at_risk: number;
      days_left: number;
      status: string;
    }[]
  >([]);
  const [margins, setMargins] = useState<
    { name: string; qty_sold: number; revenue: number; cost: number; margin: number }[]
  >([]);
  const [aging, setAging] = useState<{ name: string; balance: number; aging_bucket: string }[]>([]);
  const [slow, setSlow] = useState<{ name: string; stock: number; cost_value: number }[]>([]);
  const [reorder, setReorder] = useState<
    { name: string; stock: number; reorder_level: number; suggest_qty: number; unit?: string }[]
  >([]);
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 8) + '01');
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));

  const load = async () => {
    setTrend(await api('reports:salesTrend', 30));
    setTop(await api('reports:topMedicines', 10));
    setStock(await api('reports:stockValuation'));
    setPurchases(await api('reports:purchaseSummary', { from, to }));
    setProfit(await api('reports:profitSummary', { from, to }));
    setExpiry(await api('reports:expiryExposure'));
    setMargins(await api('reports:marginByMedicine', { from, to }));
    setAging(await api('reports:payablesAging'));
    setSlow(await api('reports:slowMoving', 60));
    setReorder(await api('reports:reorderSuggestions'));
  };

  const exportCsv = async (kind: string) => {
    const res = await api<{ ok: boolean; csv?: string; filename?: string; error?: string }>(
      'reports:exportCsv',
      kind
    );
    if (!res.ok || !res.csv) {
      alert(res.error || 'Export failed');
      return;
    }
    const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename || `${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Reports & analytics</h2>
          <p>Sales, stock valuation, purchases, and profit</p>
        </div>
        <div className="btn-row">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn secondary" onClick={load}>
            Refresh
          </button>
          <button className="btn secondary" onClick={() => exportCsv('sales')}>
            Export sales CSV
          </button>
          <button className="btn secondary" onClick={() => exportCsv('stock')}>
            Export stock CSV
          </button>
          <button className="btn secondary" onClick={() => exportCsv('payables')}>
            Export payables CSV
          </button>
        </div>
      </div>

      <div className="grid grid-3">
        <div className="card stat">
          <div className="label">Revenue</div>
          <div className="value">{formatMoney(profit?.revenue)}</div>
        </div>
        <div className="card stat">
          <div className="label">Cost</div>
          <div className="value">{formatMoney(profit?.cost)}</div>
        </div>
        <div className="card stat">
          <div className="label">Gross profit</div>
          <div className="value">{formatMoney(profit?.profit)}</div>
        </div>
      </div>

      <div className="card">
        <h3>Sales trend (30 days)</h3>
        <div style={{ width: '100%', height: 280 }}>
          <ResponsiveContainer>
            <BarChart data={trend}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number) => formatMoney(v)} />
              <Bar dataKey="total" fill="#0d6e5f" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card table-wrap">
          <h3>Top medicines (30 days)</h3>
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Qty</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {top.map((t) => (
                <tr key={t.name}>
                  <td>{t.name}</td>
                  <td>{t.qty}</td>
                  <td>{formatMoney(t.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card table-wrap">
          <h3>Purchases in range</h3>
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Supplier</th>
                <th>Date</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {purchases.map((p) => (
                <tr key={p.invoice_no}>
                  <td>{p.invoice_no}</td>
                  <td>{p.supplier_name}</td>
                  <td>{p.purchase_date}</td>
                  <td>{formatMoney(p.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card table-wrap">
        <h3>Stock valuation</h3>
        <table>
          <thead>
            <tr>
              <th>Medicine</th>
              <th>Stock</th>
              <th>Cost value</th>
              <th>MRP value</th>
            </tr>
          </thead>
          <tbody>
            {stock.map((s) => (
              <tr key={s.name}>
                <td>{s.name}</td>
                <td>{s.stock}</td>
                <td>{formatMoney(s.cost_value)}</td>
                <td>{formatMoney(s.mrp_value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-2">
        <div className="card table-wrap">
          <h3>Expiry exposure</h3>
          <p className="muted" style={{ fontSize: '0.8rem' }}>
            Batches at risk within alert window (cost at purchase price)
          </p>
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Batch</th>
                <th>Expiry</th>
                <th>Qty</th>
                <th>Cost at risk</th>
              </tr>
            </thead>
            <tbody>
              {expiry.map((e) => (
                <tr key={`${e.medicine_name}-${e.batch_no}`}>
                  <td>{e.medicine_name}</td>
                  <td>{e.batch_no}</td>
                  <td>
                    {e.expiry_date}
                    {e.days_left < 0 ? (
                      <span className="badge danger" style={{ marginLeft: 4 }}>
                        Expired
                      </span>
                    ) : (
                      <span className="muted"> ({e.days_left}d)</span>
                    )}
                  </td>
                  <td>{e.qty}</td>
                  <td>{formatMoney(e.cost_at_risk)}</td>
                </tr>
              ))}
              {expiry.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty">
                    No near-expiry stock
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card table-wrap">
          <h3>SKU gross margin</h3>
          <p className="muted" style={{ fontSize: '0.8rem' }}>
            {profit?.note || 'Sale line totals minus batch purchase cost'}
          </p>
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Qty</th>
                <th>Revenue</th>
                <th>Margin</th>
              </tr>
            </thead>
            <tbody>
              {margins.map((m) => (
                <tr key={m.name}>
                  <td>{m.name}</td>
                  <td>{m.qty_sold}</td>
                  <td>{formatMoney(m.revenue)}</td>
                  <td>{formatMoney(m.margin)}</td>
                </tr>
              ))}
              {margins.length === 0 && (
                <tr>
                  <td colSpan={4} className="empty">
                    No sales in range
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-3">
        <div className="card table-wrap">
          <h3>Payables aging</h3>
          <table>
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Balance</th>
                <th>Bucket</th>
              </tr>
            </thead>
            <tbody>
              {aging.map((a) => (
                <tr key={a.name}>
                  <td>{a.name}</td>
                  <td>{formatMoney(a.balance)}</td>
                  <td>{a.aging_bucket}</td>
                </tr>
              ))}
              {aging.length === 0 && (
                <tr>
                  <td colSpan={3} className="empty">
                    No dues
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card table-wrap">
          <h3>Slow-moving (60d)</h3>
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Stock</th>
                <th>Cost</th>
              </tr>
            </thead>
            <tbody>
              {slow.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td>{s.stock}</td>
                  <td>{formatMoney(s.cost_value)}</td>
                </tr>
              ))}
              {slow.length === 0 && (
                <tr>
                  <td colSpan={3} className="empty">
                    None
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card table-wrap">
          <h3>Reorder suggestions</h3>
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Stock</th>
                <th>Suggest</th>
              </tr>
            </thead>
            <tbody>
              {reorder.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td>
                    {r.stock}/{r.reorder_level}
                  </td>
                  <td>
                    {r.suggest_qty} {r.unit || ''}
                  </td>
                </tr>
              ))}
              {reorder.length === 0 && (
                <tr>
                  <td colSpan={3} className="empty">
                    Stock healthy
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
