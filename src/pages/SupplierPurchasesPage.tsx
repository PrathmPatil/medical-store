import { useEffect, useState } from 'react';
import { api, formatMoney } from '../lib/api';

type Purchase = {
  id: number;
  invoice_no: string;
  purchase_date: string;
  total: number;
  paid: number;
};

export default function SupplierPurchasesPage() {
  const [rows, setRows] = useState<Purchase[]>([]);

  useEffect(() => {
    api<Purchase[]>('supplierPortal:purchases').then(setRows);
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Your purchases</h2>
          <p>Orders placed with your account</p>
        </div>
      </div>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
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
                <td>{p.purchase_date}</td>
                <td>{formatMoney(p.total)}</td>
                <td>{formatMoney(p.paid)}</td>
                <td>{formatMoney(p.total - p.paid)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="empty">
                  No purchases yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
