import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney } from '../../lib/api';

type Summary = {
  storeCount: number;
  activeStores: number;
  trialStores: number;
  suspendedStores: number;
  rechargeThisMonth: number;
  billingThisMonth: number;
  expiringSoon: number;
};

type CloudShop = {
  id: string;
  name: string;
  shop_code: string;
  counters: number;
  sales: number;
  deliveries: number;
};

type CloudActivity = {
  type: string;
  createdAt: string;
  payload: {
    invoice_no?: string;
    total?: number;
    customer_name?: string;
    status?: string;
  };
};

export default function PlatformDashboardPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [shops, setShops] = useState<CloudShop[]>([]);
  const [activity, setActivity] = useState<CloudActivity[]>([]);
  const [serverError, setServerError] = useState('');

  useEffect(() => {
    api<Summary>('platform:summary').then(setSummary);
    api<{ ok?: boolean; error?: string; shops?: CloudShop[]; activity?: CloudActivity[] }>('platform:cloudActivity').then(
      (res) => {
        setShops(res.shops || []);
        setActivity(res.activity || []);
        setServerError(res.ok === false ? res.error || 'Server unreachable' : '');
      }
    );
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Platform overview</h2>
          <p>All medical stores, subscriptions, and payments</p>
        </div>
        <Link className="btn" to="/platform/stores">
          Add store
        </Link>
      </div>

      <div className="grid grid-4">
        <div className="kpi-card">
          <div className="kpi-label">Total stores</div>
          <div className="kpi-value">{summary?.storeCount ?? '—'}</div>
          <div className="kpi-foot">Registered pharmacies</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Active</div>
          <div className="kpi-value">{summary?.activeStores ?? '—'}</div>
          <div className="kpi-foot ok">
            Trial {summary?.trialStores ?? 0} · Suspended {summary?.suspendedStores ?? 0}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Recharges (month)</div>
          <div className="kpi-value">{formatMoney(summary?.rechargeThisMonth)}</div>
          <div className="kpi-foot">Credits topped up</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Billing (month)</div>
          <div className="kpi-value">{formatMoney(summary?.billingThisMonth)}</div>
          <div className="kpi-foot warn">
            {summary?.expiringSoon ?? 0} plan(s) expiring in 14 days
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Medical owners on the server</h3>
        </div>
        {serverError ? <p className="muted">{serverError}. Start the server, then reopen this screen.</p> : null}
        <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Medical shop</th>
              <th>Shop code</th>
              <th>Counters</th>
              <th>Bills</th>
              <th>Deliveries</th>
            </tr>
          </thead>
          <tbody>
            {shops.length === 0 ? (
              <tr>
                <td colSpan={5}>No medical shop has registered yet.</td>
              </tr>
            ) : (
              shops.map((shop) => (
                <tr key={shop.id}>
                  <td>{shop.name}</td>
                  <td>{shop.shop_code}</td>
                  <td>{shop.counters}</td>
                  <td>{shop.sales}</td>
                  <td>{shop.deliveries}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Latest bills and delivery updates</h3>
        </div>
        <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>What</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {activity.length === 0 ? (
              <tr>
                <td colSpan={3}>Nothing synced yet.</td>
              </tr>
            ) : (
              activity.map((row, index) => (
                <tr key={`${row.createdAt}-${index}`}>
                  <td>{row.createdAt}</td>
                  <td>{row.type === 'delivery.event' ? 'Delivery' : 'Bill'}</td>
                  <td>
                    {row.type === 'delivery.event'
                      ? `${row.payload.customer_name || 'Parcel'} · ${row.payload.status || ''}`
                      : `${row.payload.invoice_no || 'Sale'} · ${formatMoney(row.payload.total)}`}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Quick actions</h3>
        </div>
        <div className="quick-grid">
          <Link className="quick-action" to="/platform/stores">
            Medical stores
          </Link>
          <Link className="quick-action" to="/platform/plans">
            Subscription plans
          </Link>
          <Link className="quick-action" to="/platform/recharges">
            Record recharge
          </Link>
          <Link className="quick-action" to="/platform/billing">
            Billing invoices
          </Link>
        </div>
      </div>
    </div>
  );
}
