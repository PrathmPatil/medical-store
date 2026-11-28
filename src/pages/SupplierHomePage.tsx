import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';

type Summary = {
  supplier: { name: string; phone?: string; balance: number };
  purchases: { count: number; total: number };
  unread: number;
};

export default function SupplierHomePage() {
  const [data, setData] = useState<Summary | null>(null);

  useEffect(() => {
    api<Summary>('supplierPortal:summary').then(setData);
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Welcome{data?.supplier?.name ? `, ${data.supplier.name}` : ''}</h2>
          <p>Your supplier dashboard</p>
        </div>
        <Link className="btn" to="/supplier/chat">
          Open chat {data && data.unread > 0 ? `(${data.unread})` : ''}
        </Link>
      </div>

      <div className="grid grid-3">
        <div className="card stat">
          <div className="label">Outstanding balance</div>
          <div className="value">{formatMoney(data?.supplier?.balance)}</div>
        </div>
        <div className="card stat">
          <div className="label">Purchases</div>
          <div className="value">{data?.purchases.count ?? 0}</div>
          <div className="muted">{formatMoney(data?.purchases.total)} total</div>
        </div>
        <div className="card stat">
          <div className="label">Unread messages</div>
          <div className="value">{data?.unread ?? 0}</div>
        </div>
      </div>
    </div>
  );
}
