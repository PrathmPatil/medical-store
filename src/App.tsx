import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { homePathForRole, normalizeRole } from './lib/roles';
import LoginPage from './pages/LoginPage';
import ForcePasswordPage from './pages/ForcePasswordPage';
import AppLayout from './components/AppLayout';
import SupplierLayout from './components/SupplierLayout';
import DeliveryLayout from './components/DeliveryLayout';
import DashboardPage from './pages/DashboardPage';
import MedicinesPage from './pages/MedicinesPage';
import MedicineDetailPage from './pages/MedicineDetailPage';
import SuppliersPage from './pages/SuppliersPage';
import PurchasesPage from './pages/PurchasesPage';
import PurchaseFormPage from './pages/PurchaseFormPage';
import InvoiceScanPage from './pages/InvoiceScanPage';
import BillingPage from './pages/BillingPage';
import SalesPage from './pages/SalesPage';
import InvoicePage from './pages/InvoicePage';
import CustomersPage from './pages/CustomersPage';
import ReturnsPage from './pages/ReturnsPage';
import AlertsPage from './pages/AlertsPage';
import ReportsPage from './pages/ReportsPage';
import SettingsPage from './pages/SettingsPage';
import ChatPage from './pages/ChatPage';
import SupplierHomePage from './pages/SupplierHomePage';
import SupplierPurchasesPage from './pages/SupplierPurchasesPage';
import SupplierBalancePage from './pages/SupplierBalancePage';
import DeliveryHomePage from './pages/DeliveryHomePage';
import DeliveriesPage from './pages/DeliveriesPage';
import SupplierCustomersPage from './pages/SupplierCustomersPage';
import StocktakePage from './pages/StocktakePage';
import PurchaseOrdersPage from './pages/PurchaseOrdersPage';
import SupplierReturnsPage from './pages/SupplierReturnsPage';
import PlatformLayout from './components/PlatformLayout';
import PlatformDashboardPage from './pages/platform/PlatformDashboardPage';
import PlatformStoresPage from './pages/platform/PlatformStoresPage';
import PlatformPlansPage from './pages/platform/PlatformPlansPage';
import PlatformRechargesPage from './pages/platform/PlatformRechargesPage';
import PlatformBillingPage from './pages/platform/PlatformBillingPage';

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="content">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.must_change_password) return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (normalizeRole(user?.role || '') !== 'admin') return <Navigate to={homePathForRole(user?.role || 'shop')} replace />;
  return <>{children}</>;
}

function AdminOrShop({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const role = normalizeRole(user?.role || '');
  const shopLike = ['admin', 'shop', 'pharmacist', 'inventory', 'accountant'].includes(role);
  if (!shopLike) {
    return <Navigate to={homePathForRole(role)} replace />;
  }
  return <>{children}</>;
}

function SupplierOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (normalizeRole(user?.role || '') !== 'supplier') {
    return <Navigate to={homePathForRole(user?.role || 'admin')} replace />;
  }
  return <>{children}</>;
}

function DeliveryOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (normalizeRole(user?.role || '') !== 'delivery') {
    return <Navigate to={homePathForRole(user?.role || 'admin')} replace />;
  }
  return <>{children}</>;
}

function PlatformOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (normalizeRole(user?.role || '') !== 'platform_owner') {
    return <Navigate to={homePathForRole(user?.role || 'admin')} replace />;
  }
  return <>{children}</>;
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="login-page">
        <div className="login-card">Loading…</div>
      </div>
    );
  }

  const loginRedirect = user
    ? user.must_change_password
      ? '/change-password'
      : homePathForRole(user.role)
    : null;

  return (
    <Routes>
      <Route
        path="/login"
        element={loginRedirect ? <Navigate to={loginRedirect} replace /> : <LoginPage />}
      />
      <Route
        path="/change-password"
        element={
          !user ? (
            <Navigate to="/login" replace />
          ) : user.must_change_password ? (
            <ForcePasswordPage />
          ) : (
            <Navigate to={homePathForRole(user.role)} replace />
          )
        }
      />

      {/* Admin dashboard */}
      <Route
        path="/"
        element={
          <Protected>
            <AdminOnly>
              <AppLayout />
            </AdminOnly>
          </Protected>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="medicines" element={<MedicinesPage />} />
        <Route path="medicines/:id" element={<MedicineDetailPage />} />
        <Route path="suppliers" element={<SuppliersPage />} />
        <Route path="purchases" element={<PurchasesPage />} />
        <Route path="purchases/new" element={<PurchaseFormPage />} />
        <Route path="purchases/scan" element={<InvoiceScanPage />} />
        <Route path="purchase-orders" element={<PurchaseOrdersPage />} />
        <Route path="supplier-returns" element={<SupplierReturnsPage />} />
        <Route path="stocktake" element={<StocktakePage />} />
        <Route path="billing" element={<BillingPage />} />
        <Route path="sales" element={<SalesPage />} />
        <Route path="sales/:id" element={<InvoicePage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="returns" element={<ReturnsPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="deliveries" element={<DeliveriesPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      {/* Medical shop dashboard */}
      <Route
        path="/shop"
        element={
          <Protected>
            <AdminOrShop>
              <AppLayout variant="shop" />
            </AdminOrShop>
          </Protected>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="medicines" element={<MedicinesPage />} />
        <Route path="medicines/:id" element={<MedicineDetailPage />} />
        <Route path="billing" element={<BillingPage />} />
        <Route path="sales" element={<SalesPage />} />
        <Route path="sales/:id" element={<InvoicePage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="returns" element={<ReturnsPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="deliveries" element={<DeliveriesPage />} />
        <Route path="purchase-orders" element={<PurchaseOrdersPage />} />
        <Route path="purchases/scan" element={<InvoiceScanPage />} />
        <Route path="supplier-returns" element={<SupplierReturnsPage />} />
        <Route path="stocktake" element={<StocktakePage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      <Route
        path="/supplier"
        element={
          <Protected>
            <SupplierOnly>
              <SupplierLayout />
            </SupplierOnly>
          </Protected>
        }
      >
        <Route index element={<SupplierHomePage />} />
        <Route path="purchases" element={<SupplierPurchasesPage />} />
        <Route path="balance" element={<SupplierBalancePage />} />
        <Route path="customers" element={<SupplierCustomersPage />} />
        <Route path="deliveries" element={<DeliveriesPage />} />
        <Route path="chat" element={<ChatPage />} />
      </Route>

      <Route
        path="/delivery"
        element={
          <Protected>
            <DeliveryOnly>
              <DeliveryLayout />
            </DeliveryOnly>
          </Protected>
        }
      >
        <Route index element={<DeliveryHomePage />} />
        <Route path="jobs" element={<DeliveriesPage />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      <Route
        path="/platform"
        element={
          <Protected>
            <PlatformOnly>
              <PlatformLayout />
            </PlatformOnly>
          </Protected>
        }
      >
        <Route index element={<PlatformDashboardPage />} />
        <Route path="stores" element={<PlatformStoresPage />} />
        <Route path="plans" element={<PlatformPlansPage />} />
        <Route path="recharges" element={<PlatformRechargesPage />} />
        <Route path="billing" element={<PlatformBillingPage />} />
      </Route>

      <Route
        path="*"
        element={<Navigate to={user ? homePathForRole(user.role) : '/login'} replace />}
      />
    </Routes>
  );
}
