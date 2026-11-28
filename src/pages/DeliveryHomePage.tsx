import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

type Summary = { pending: number; out: number; deliveredToday: number };

export default function DeliveryHomePage() {
  const [data, setData] = useState<Summary | null>(null);

  useEffect(() => {
    api<Summary>('deliveryPortal:summary').then(setData);
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Delivery dashboard</h2>
          <p>Your jobs for today</p>
        </div>
        <Link className="btn" to="/delivery/jobs">
          Open jobs
        </Link>
      </div>
      <div className="grid grid-3">
        <div className="card stat">
          <div className="label">Pending</div>
          <div className="value">{data?.pending ?? 0}</div>
        </div>
        <div className="card stat">
          <div className="label">Out for delivery</div>
          <div className="value">{data?.out ?? 0}</div>
        </div>
        <div className="card stat">
          <div className="label">Delivered today</div>
          <div className="value">{data?.deliveredToday ?? 0}</div>
        </div>
      </div>
    </div>
  );
}
