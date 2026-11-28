import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import ConnectivityBanner from './ConnectivityBanner';

export default function SupplierLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const onLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="app-shell">
      <aside className="sidebar no-print">
        <div className="brand">
          <h1>Supplier Portal</h1>
          <p>Partner workspace</p>
        </div>
        <nav className="nav">
          <NavLink to="/supplier" end>
            Home
          </NavLink>
          <NavLink to="/supplier/purchases">Purchases</NavLink>
          <NavLink to="/supplier/balance">Balance</NavLink>
          <NavLink to="/supplier/customers">Customers</NavLink>
          <NavLink to="/supplier/deliveries">Deliveries</NavLink>
          <NavLink to="/supplier/chat">Chat</NavLink>
        </nav>
        <div className="sidebar-footer">
          <div>{user?.full_name}</div>
          <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: '0.78rem' }}>Supplier</div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar no-print">
          <div>
            <strong>Supplier Desktop</strong>
            <ConnectivityBanner />
          </div>
          <button className="btn secondary" onClick={onLogout}>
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
