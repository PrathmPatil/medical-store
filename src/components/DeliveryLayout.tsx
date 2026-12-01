import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { roleLabel } from '../lib/roles';
import ConnectivityBanner from './ConnectivityBanner';

export default function DeliveryLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="app-shell">
      <aside className="sidebar no-print">
        <div className="brand">
          <h1>PharmaCounter Delivery</h1>
          <p>Orders on the road</p>
        </div>
        <nav className="nav">
          <NavLink to="/delivery" end>
            Dashboard
          </NavLink>
          <NavLink to="/delivery/jobs">My deliveries</NavLink>
          <NavLink to="/delivery/chat">Chat</NavLink>
          <NavLink to="/delivery/settings">Settings</NavLink>
        </nav>
        <div className="sidebar-footer">
          <div>{user?.full_name}</div>
          <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: '0.78rem' }}>
            {roleLabel(user?.role || 'delivery')}
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar no-print">
          <div>
            <strong>Delivery Desktop</strong>
            <ConnectivityBanner />
          </div>
          <button
            className="btn secondary"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            Logout
          </button>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
