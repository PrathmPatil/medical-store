import { useEffect, useState } from 'react';
import { api, formatMoney } from '../lib/api';

type Payment = {
  id: number;
  amount: number;
  payment_date: string;
  method: string;
  notes?: string;
};

type Summary = {
  supplier: { balance: number; name: string };
};

export default function SupplierBalancePage() {
  const [balance, setBalance] = useState(0);
  const [payments, setPayments] = useState<Payment[]>([]);

  useEffect(() => {
    api<Summary>('supplierPortal:summary').then((s) => setBalance(s.supplier.balance));
    api<Payment[]>('supplierPortal:payments').then(setPayments);
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Balance & payments</h2>
          <p>Outstanding amount and payment history</p>
        </div>
      </div>
      <div className="card stat" style={{ maxWidth: 320 }}>
        <div className="label">Outstanding</div>
        <div className="value">{formatMoney(balance)}</div>
      </div>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Amount</th>
              <th>Method</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id}>
                <td>{p.payment_date}</td>
                <td>{formatMoney(p.amount)}</td>
                <td>{p.method}</td>
                <td>{p.notes || '—'}</td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr>
                <td colSpan={4} className="empty">
                  No payments recorded
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
