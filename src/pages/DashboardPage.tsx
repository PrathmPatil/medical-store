import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAppBase } from '../lib/paths';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  IconBox,
  IconCart,
  IconChart,
  IconClock,
  IconPill,
  IconPos,
  IconRupee,
  IconWarning,
} from '../components/Icons';

type Summary = {
  todaySales: { total: number; count: number };
  monthSales: number;
  lowStockCount: number;
  expiringCount: number;
  expiredCount?: number;
  inStockCount?: number;
  totalSkuCount?: number;
  stockValue: number;
};

type SaleRow = {
  id: number;
  invoice_no: string;
  sale_date: string;
  created_at?: string;
  customer_name?: string;
  total: number;
  payment_method?: string;
  paid?: number;
};

const STOCK_COLORS = ['#0f8a5f', '#f5a524', '#ef6c3a', '#d64545'];

export default function DashboardPage() {
  const { user } = useAuth();
  const base = useAppBase();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [trend, setTrend] = useState<{ date: string; total: number }[]>([]);
  const [recent, setRecent] = useState<SaleRow[]>([]);
  const [range, setRange] = useState<7 | 14 | 30>(7);
  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    api<Summary>('dashboard:summary').then(setSummary);
    api<SaleRow[]>('sales:list').then((rows) => setRecent(rows.slice(0, 6)));
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    api<{ date: string; total: number }[]>('reports:salesTrend', range).then(setTrend);
  }, [isAdmin, range]);

  const stockPie = useMemo(() => {
    const inStock = summary?.inStockCount ?? 0;
    const low = summary?.lowStockCount ?? 0;
    const near = summary?.expiringCount ?? 0;
    const expired = summary?.expiredCount ?? 0;
    return [
      { name: 'In Stock', value: Math.max(inStock, 0) },
      { name: 'Low Stock', value: low },
      { name: 'Near Expiry', value: near },
      { name: 'Expired', value: expired },
    ].filter((d) => d.value > 0);
  }, [summary]);

  const totalStock = summary?.totalSkuCount ?? stockPie.reduce((s, d) => s + d.value, 0);

  const todayLabel = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return (
    <div className="dash">
      <div className="page-header">
        <div>
          <h2>Dashboard</h2>
          <p>Welcome back, {user?.full_name || user?.username}!</p>
        </div>
        <div className="date-chip">
          <IconClock size={15} />
          <span>Today, {todayLabel}</span>
        </div>
      </div>

      <div className="grid grid-4">
        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Today&apos;s Sales</div>
              <div className="kpi-value">{formatMoney(summary?.todaySales.total)}</div>
            </div>
            <div className="kpi-icon mint">
              <IconRupee size={18} />
            </div>
          </div>
          <div className="kpi-foot ok">This month {formatMoney(summary?.monthSales)}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Total Bills</div>
              <div className="kpi-value">{summary?.todaySales.count ?? 0}</div>
            </div>
            <div className="kpi-icon blue">
              <IconPos size={18} />
            </div>
          </div>
          <div className="kpi-foot">Bills created today</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Low Stock</div>
              <div className="kpi-value">{summary?.lowStockCount ?? '—'}</div>
            </div>
            <div className="kpi-icon orange">
              <IconWarning size={18} />
            </div>
          </div>
          <Link className="kpi-foot warn" to={`${base}/alerts`}>
            Need attention →
          </Link>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Near Expiry</div>
              <div className="kpi-value">{summary?.expiringCount ?? '—'}</div>
            </div>
            <div className="kpi-icon rose">
              <IconClock size={18} />
            </div>
          </div>
          {isAdmin ? (
            <div className="kpi-foot">Stock value {formatMoney(summary?.stockValue)}</div>
          ) : (
            <Link className="kpi-foot" to={`${base}/alerts`}>
              View alerts →
            </Link>
          )}
        </div>
      </div>

      <div className="dash-mid">
        {isAdmin && (
          <div className="card dash-chart">
            <div className="card-head">
              <h3>Sales Trend</h3>
              <div className="seg">
                {[7, 14, 30].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={range === d ? 'active' : ''}
                    onClick={() => setRange(d as 7 | 14 | 30)}
                  >
                    {d}D
                  </button>
                ))}
              </div>
            </div>
            <div className="chart-box">
              <ResponsiveContainer>
                <AreaChart data={trend}>
                  <defs>
                    <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0f8a5f" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#0f8a5f" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5ece8" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#6b7c74' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#6b7c74' }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip formatter={(v: number) => formatMoney(v)} />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#0f8a5f"
                    strokeWidth={2.5}
                    fill="url(#salesFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        <div className="card dash-stock">
          <div className="card-head">
            <h3>Stock Summary</h3>
          </div>
          <div className="stock-summary">
            <div className="donut-wrap">
              <ResponsiveContainer width="100%" height={180}>
                <PieChart>
                  <Pie
                    data={stockPie.length ? stockPie : [{ name: 'Empty', value: 1 }]}
                    dataKey="value"
                    innerRadius={52}
                    outerRadius={74}
                    paddingAngle={2}
                  >
                    {(stockPie.length ? stockPie : [{ name: 'Empty', value: 1 }]).map((_, i) => (
                      <Cell key={i} fill={stockPie.length ? STOCK_COLORS[i % STOCK_COLORS.length] : '#dfe8e3'} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-center">
                <strong>{totalStock}</strong>
                <span>SKUs</span>
              </div>
            </div>
            <div className="stock-legend">
              {[
                { label: 'In Stock', value: summary?.inStockCount ?? 0, color: STOCK_COLORS[0] },
                { label: 'Low Stock', value: summary?.lowStockCount ?? 0, color: STOCK_COLORS[1] },
                { label: 'Near Expiry', value: summary?.expiringCount ?? 0, color: STOCK_COLORS[2] },
                { label: 'Expired', value: summary?.expiredCount ?? 0, color: STOCK_COLORS[3] },
              ].map((row) => (
                <div key={row.label} className="legend-row">
                  <span className="legend-dot" style={{ background: row.color }} />
                  <span>{row.label}</span>
                  <strong>{row.value}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="dash-bottom">
        <div className="card">
          <div className="card-head">
            <h3>Recent Sales</h3>
            <Link className="text-link" to={`${base}/sales`}>
              View all
            </Link>
          </div>
          {recent.length === 0 ? (
            <div className="empty-state">
              <strong>No sales yet</strong>
              <span>Open POS to create your first bill.</span>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Amount</th>
                    <th>Pay</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Link to={`${base}/sales/${s.id}`}>{s.invoice_no}</Link>
                      </td>
                      <td>{s.sale_date}</td>
                      <td>{s.customer_name || 'Walk-in'}</td>
                      <td>{formatMoney(s.total)}</td>
                      <td>
                        <span className="badge ok">{s.payment_method || 'cash'}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h3>Quick Actions</h3>
          </div>
          <div className="quick-grid">
            <Link className="quick-action" to={`${base}/billing`}>
              <span className="quick-icon">
                <IconPos size={20} />
              </span>
              <span>New Sale (POS)</span>
            </Link>
            <Link className="quick-action" to={`${base}/medicines`}>
              <span className="quick-icon">
                <IconPill size={20} />
              </span>
              <span>Add Medicine</span>
            </Link>
            <Link
              className="quick-action"
              to={isAdmin ? '/purchases/new' : `${base}/purchase-orders`}
            >
              <span className="quick-icon">
                <IconCart size={20} />
              </span>
              <span>New Purchase</span>
            </Link>
            <Link className="quick-action" to={isAdmin ? '/stocktake' : `${base}/stocktake`}>
              <span className="quick-icon">
                <IconBox size={20} />
              </span>
              <span>Stocktake</span>
            </Link>
            {(isAdmin || user?.role === 'accountant') && (
              <Link className="quick-action" to={isAdmin ? '/reports' : `${base}/reports`}>
                <span className="quick-icon">
                  <IconChart size={20} />
                </span>
                <span>View Reports</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
