import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';

type Purchase = {
  id: number;
  invoice_no: string;
  supplier_name: string;
  purchase_date: string;
  total: number;
  paid: number;
};

export default function PurchasesPage() {
  const [rows, setRows] = useState<Purchase[]>([]);

  useEffect(() => {
    api<Purchase[]>('purchases:list').then(setRows);
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Purchases</h2>
          <p>Stock-in from suppliers</p>
        </div>
        <div className="btn-row">
          <Link className="btn secondary" to="/purchases/scan">
            Scan invoice
          </Link>
          <Link className="btn" to="/purchases/new">
            New purchase
          </Link>
        </div>
      </div>
      <div className="card">
        {rows.length === 0 ? (
          <div className="empty-state">
            <strong>No purchases yet</strong>
            <span>Scan an invoice or create a purchase to add stock.</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Supplier</th>
                  <th>Date</th>
                  <th>Total</th>
                  <th>Paid</th>
                  <th>Due</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td>{p.invoice_no}</td>
                    <td>{p.supplier_name}</td>
                    <td>{p.purchase_date}</td>
                    <td>{formatMoney(p.total)}</td>
                    <td>{formatMoney(p.paid)}</td>
                    <td>{formatMoney(p.total - p.paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
