import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { roleLabel } from '../lib/roles';
import {
  IconBox,
  IconChart,
  IconClipboard,
  IconDashboard,
  IconLogout,
  IconRupee,
} from './Icons';

export default function PlatformLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const onLogout = async () => {
    await logout();
    navigate('/login');
  };

  const initials = (user?.full_name || user?.username || 'O')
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
            +
          </div>
          <div>
            <h1>PharmaCounter Platform</h1>
            <p>Business owner</p>
          </div>
        </div>
        <nav className="nav">
          <NavLink to="/platform" end className="nav-link">
            <span className="nav-icon">
              <IconDashboard size={17} />
            </span>
            <span className="nav-label">Overview</span>
          </NavLink>
          <NavLink to="/platform/stores" className="nav-link">
            <span className="nav-icon">
              <IconBox size={17} />
            </span>
            <span className="nav-label">Medical stores</span>
          </NavLink>
          <NavLink to="/platform/plans" className="nav-link">
            <span className="nav-icon">
              <IconClipboard size={17} />
            </span>
            <span className="nav-label">Plans</span>
          </NavLink>
          <NavLink to="/platform/recharges" className="nav-link">
            <span className="nav-icon">
              <IconRupee size={17} />
            </span>
            <span className="nav-label">Recharges</span>
          </NavLink>
          <NavLink to="/platform/billing" className="nav-link">
            <span className="nav-icon">
              <IconChart size={17} />
            </span>
            <span className="nav-label">Billing</span>
          </NavLink>
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="avatar sm">{initials}</div>
            <div>
              <div className="sidebar-user-name">{user?.full_name || user?.username}</div>
              <div className="sidebar-user-role">{roleLabel(user?.role || '')}</div>
            </div>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar no-print">
          <div>
            <strong>Platform console</strong>
            <div className="muted compact">Manage all customer pharmacies, plans, and payments</div>
          </div>
          <div className="topbar-right">
            <div className="top-user">
              <div className="avatar">{initials}</div>
              <div className="top-user-meta">
                <strong>{user?.full_name || user?.username}</strong>
                <span>{roleLabel(user?.role || '')}</span>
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
