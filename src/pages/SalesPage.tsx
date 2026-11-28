import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';
import { useAppBase } from '../lib/paths';

type Sale = {
  id: number;
  invoice_no: string;
  sale_date: string;
  customer_name?: string;
  total: number;
  payment_method: string;
};

export default function SalesPage() {
  const base = useAppBase();
  const [rows, setRows] = useState<Sale[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = async () => {
    if (from && to) setRows(await api<Sale[]>('sales:list', { from, to }));
    else setRows(await api<Sale[]>('sales:list'));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Sales</h2>
          <p>Invoice history</p>
        </div>
        <Link className="btn" to={`${base}/billing`}>
          New bill
        </Link>
      </div>
      <div className="search-bar">
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn secondary" onClick={load}>
          Filter
        </button>
      </div>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Date</th>
              <th>Customer</th>
              <th>Total</th>
              <th>Payment</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{s.invoice_no}</td>
                <td>{s.sale_date}</td>
                <td>{s.customer_name || 'Walk-in'}</td>
                <td>{formatMoney(s.total)}</td>
                <td>{s.payment_method}</td>
                <td>
                  <Link className="btn secondary" to={`${base}/sales/${s.id}`}>
                    View
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
