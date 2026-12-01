import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import {
  canManagePurchases,
  canAccessDeviceSettings,
  canManageSettings,
  settingsPathForRole,
  canViewReports,
  normalizeRole,
  roleLabel,
} from '../lib/roles';
import ConnectivityBanner from './ConnectivityBanner';
import {
  IconBell,
  IconBox,
  IconCart,
  IconChart,
  IconChat,
  IconClipboard,
  IconCross,
  IconDashboard,
  IconLogout,
  IconPill,
  IconPos,
  IconReturn,
  IconScan,
  IconSearch,
  IconSettings,
  IconTruck,
  IconUsers,
  IconWarning,
} from './Icons';

type Props = { variant?: 'admin' | 'shop' };

type NavItem = {
  to: string;
  label: string;
  end?: boolean;
  icon: ReactNode;
  badge?: number;
};

export default function AppLayout({ variant = 'admin' }: Props) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [shopName, setShopName] = useState('PharmaCounter');
  const [alertCount, setAlertCount] = useState(0);
  const [search, setSearch] = useState('');
  const role = normalizeRole(user?.role || 'admin');
  const isAdmin = role === 'admin' && variant === 'admin';
  const base = variant === 'shop' ? '/shop' : '';
  const purchase = canManagePurchases(role);
  const reports = canViewReports(role);
  const settings = canManageSettings(role) || canAccessDeviceSettings(role);

  useEffect(() => {
    api<Record<string, string>>('settings:getAll').then((s) => {
      if (s.shop_name) setShopName(s.shop_name);
    });
    Promise.all([api<unknown[]>('alerts:lowStock'), api<unknown[]>('alerts:expiry')]).then(
      ([low, exp]) => setAlertCount(low.length + exp.length)
    );
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        document.getElementById('global-search')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onLogout = async () => {
    await logout();
    navigate('/login');
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = search.trim().toLowerCase();
    if (!q) return;
    if (q.includes('bill') || q.includes('pos') || q.includes('sale')) {
      navigate(`${base}/billing`);
    } else if (q.includes('medicine') || q.includes('stock')) {
      navigate(`${base}/medicines`);
    } else if (q.includes('customer')) {
      navigate(`${base}/customers`);
    } else if (q.includes('purchase') || q.includes('supplier')) {
      navigate(isAdmin ? '/purchases' : `${base}/purchase-orders`);
    } else if (q.includes('report')) {
      navigate(isAdmin ? '/reports' : `${base}/reports`);
    } else if (q.includes('alert')) {
      navigate(`${base}/alerts`);
    } else {
      navigate(`${base}/medicines`);
    }
  };

  const items = useMemo(() => {
    const nav: NavItem[] = [
      { to: base || '/', label: 'Dashboard', end: true, icon: <IconDashboard size={17} /> },
      { to: `${base}/billing`, label: 'POS Billing', icon: <IconPos size={17} /> },
      { to: `${base}/medicines`, label: 'Medicines', icon: <IconPill size={17} /> },
    ];
    if (isAdmin) nav.push({ to: '/suppliers', label: 'Suppliers', icon: <IconTruck size={17} /> });
    if (isAdmin || purchase) {
      nav.push({
        to: isAdmin ? '/purchases' : `${base}/purchase-orders`,
        label: isAdmin ? 'Purchases' : 'Purchase orders',
        icon: <IconCart size={17} />,
      });
    }
    if (purchase) {
      nav.push({
        to: isAdmin ? '/purchases/scan' : `${base}/purchases/scan`,
        label: 'Scan invoice',
        icon: <IconScan size={17} />,
      });
    }
    if (isAdmin) {
      nav.push({ to: '/purchase-orders', label: 'Purchase orders', icon: <IconClipboard size={17} /> });
      nav.push({ to: '/supplier-returns', label: 'Supplier returns', icon: <IconReturn size={17} /> });
    }
    if (isAdmin || purchase) {
      nav.push({
        to: isAdmin ? '/stocktake' : `${base}/stocktake`,
        label: 'Stocktake',
        icon: <IconBox size={17} />,
      });
    }
    nav.push(
      { to: `${base}/sales`, label: 'Sales', icon: <IconChart size={17} /> },
      { to: `${base}/customers`, label: 'Customers', icon: <IconUsers size={17} /> },
      { to: `${base}/returns`, label: 'Sales returns', icon: <IconReturn size={17} /> },
      { to: `${base}/chat`, label: 'Messages', icon: <IconChat size={17} /> },
      { to: `${base}/deliveries`, label: 'Deliveries', icon: <IconTruck size={17} /> },
      {
        to: `${base}/alerts`,
        label: 'Alerts',
        icon: <IconWarning size={17} />,
        badge: alertCount > 0 ? alertCount : undefined,
      }
    );
    if (isAdmin || reports) {
      nav.push({
        to: isAdmin ? '/reports' : `${base}/reports`,
        label: 'Reports',
        icon: <IconChart size={17} />,
      });
    }
    if (settings) {
      nav.push({
        to: settingsPathForRole(role),
        label: 'Settings',
        icon: <IconSettings size={17} />,
      });
    }
    return nav;
  }, [alertCount, base, isAdmin, purchase, reports, role, settings]);

  const initials = (user?.full_name || user?.username || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="app-shell">
      <aside className="sidebar no-print">
        <div className="brand">
          <div className="brand-mark" aria-hidden>
            <IconCross size={18} />
          </div>
          <div>
            <h1>{shopName}</h1>
            <p>{variant === 'shop' ? 'Shop floor' : 'Admin console'}</p>
          </div>
        </div>

        <nav className="nav">
          {items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className="nav-link">
              <span className="nav-icon">{item.icon}</span>
              <span className="nav-label">{item.label}</span>
              {item.badge != null && <span className="nav-badge">{item.badge}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="avatar sm">{initials}</div>
            <div>
              <div className="sidebar-user-name">{user?.full_name || user?.username}</div>
              <div className="sidebar-user-role">{roleLabel(role)}</div>
            </div>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar no-print">
          <form className="top-search" onSubmit={onSearch}>
            <IconSearch size={16} />
            <input
              id="global-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search medicines, customers…"
            />
            <kbd>Ctrl K</kbd>
          </form>

          <div className="topbar-right">
            <ConnectivityBanner />
            <button
              type="button"
              className="icon-btn"
              title="Alerts"
              onClick={() => navigate(`${base}/alerts`)}
            >
              <IconBell size={18} />
              {alertCount > 0 && <span className="icon-btn-dot">{alertCount}</span>}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => navigate(`${base}/billing`)}
            >
              New Sale
            </button>
            <div className="top-user">
              <div className="avatar">{initials}</div>
              <div className="top-user-meta">
                <strong>{user?.full_name || user?.username}</strong>
                <span>{roleLabel(role)}</span>
              </div>
              <button type="button" className="icon-btn" title="Logout" onClick={onLogout}>
                <IconLogout size={16} />
              </button>
            </div>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
