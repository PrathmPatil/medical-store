import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

type Low = { id: number; name: string; stock: number; reorder_level: number; unit?: string };
type Exp = {
  id: number;
  medicine_name: string;
  batch_no: string;
  expiry_date: string;
  qty: number;
  status: string;
};

export default function AlertsPage() {
  const [low, setLow] = useState<Low[]>([]);
  const [exp, setExp] = useState<Exp[]>([]);

  useEffect(() => {
    api<Low[]>('alerts:lowStock').then(setLow);
    api<Exp[]>('alerts:expiry').then(setExp);
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Alerts</h2>
          <p>Low stock and near-expiry batches</p>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h3>Low stock ({low.length})</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Stock</th>
                  <th>Reorder</th>
                </tr>
              </thead>
              <tbody>
                {low.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <Link to={`/medicines/${m.id}`}>{m.name}</Link>
                    </td>
                    <td>
                      <span className="badge warn">
                        {m.stock} {m.unit}
                      </span>
                    </td>
                    <td>{m.reorder_level}</td>
                  </tr>
                ))}
                {low.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty">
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
