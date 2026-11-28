export type AppRole =
  | 'admin'
  | 'shop'
  | 'supplier'
  | 'delivery'
  | 'cashier'
  | 'pharmacist'
  | 'inventory'
  | 'accountant'
  | 'platform_owner';

export type SessionUser = {
  id: number;
  username: string;
  role: AppRole;
  full_name: string;
  supplier_id?: number | null;
  must_change_password?: boolean;
};

let currentUser: SessionUser | null = null;

/** In-memory login backoff (per username). */
const loginAttempts = new Map<string, { fails: number; lockedUntil: number }>();

export function checkLoginBackoff(username: string): string | null {
  const key = username.trim().toLowerCase();
  const row = loginAttempts.get(key);
  if (!row) return null;
  if (row.lockedUntil > Date.now()) {
    const secs = Math.ceil((row.lockedUntil - Date.now()) / 1000);
    return `Too many failed attempts. Try again in ${secs}s`;
  }
  return null;
}

export function recordLoginFailure(username: string) {
  const key = username.trim().toLowerCase();
  const prev = loginAttempts.get(key) || { fails: 0, lockedUntil: 0 };
  const fails = prev.fails + 1;
  // Lock after 5 fails: 30s, then 2m, then 5m
  let lockedUntil = 0;
  if (fails >= 5) {
    const tier = fails >= 10 ? 300_000 : fails >= 7 ? 120_000 : 30_000;
    lockedUntil = Date.now() + tier;
  }
  loginAttempts.set(key, { fails, lockedUntil });
}

export function clearLoginFailures(username: string) {
  loginAttempts.delete(username.trim().toLowerCase());
}

export function normalizeRole(role: string): AppRole {
  if (role === 'cashier') return 'shop';
  return role as AppRole;
}

/** Shell path group: platform owner vs admin console vs shop vs supplier vs delivery */
export function portalForRole(
  role: string
): 'platform' | 'admin' | 'shop' | 'supplier' | 'delivery' {
  const r = normalizeRole(role);
  if (r === 'platform_owner') return 'platform';
  if (r === 'supplier') return 'supplier';
  if (r === 'delivery') return 'delivery';
  if (r === 'admin') return 'admin';
  // shop, pharmacist, inventory, accountant → shop shell
  return 'shop';
}

export function setSession(user: SessionUser | null) {
  currentUser = user
    ? { ...user, role: normalizeRole(user.role) }
    : null;
}

export function getSession() {
  return currentUser;
}

export function clearSession() {
  currentUser = null;
}

/** Auth only — allows password-change-required sessions (logout / change password). */
export function requireAuthAllowPasswordChange() {
  if (!currentUser) throw new Error('Not authenticated');
  return currentUser;
}

export function requireAuth() {
  const user = requireAuthAllowPasswordChange();
  if (user.must_change_password) {
    throw new Error('Password change required before continuing');
  }
  return user;
}

export function requireAdmin() {
  const user = requireAuth();
  if (user.role !== 'admin') throw new Error('Admin access required');
  return user;
}

export function requirePlatformOwner() {
  const user = requireAuth();
  if (user.role !== 'platform_owner') throw new Error('Platform owner access required');
  return user;
}

export function requireShopStaff() {
  const user = requireAuth();
  const ok = ['admin', 'shop', 'pharmacist', 'inventory', 'accountant'].includes(user.role);
  if (!ok) throw new Error('Shop staff access required');
  return user;
}

export function requireInventory() {
  const user = requireAuth();
  if (!['admin', 'inventory'].includes(user.role)) {
    throw new Error('Inventory access required');
  }
  return user;
}

export function requirePurchaseAccess() {
  const user = requireAuth();
  if (!['admin', 'inventory'].includes(user.role)) {
    throw new Error('Purchase access required');
  }
  return user;
}

export function requireAccountant() {
  const user = requireAuth();
  if (!['admin', 'accountant'].includes(user.role)) {
    throw new Error('Accountant access required');
  }
  return user;
}

export function requireDelivery() {
  const user = requireAuth();
  if (user.role !== 'delivery' && user.role !== 'admin') {
    throw new Error('Delivery access required');
  }
  return user;
}

export function homePathForRole(role: string) {
  const portal = portalForRole(role);
  if (portal === 'platform') return '/platform';
  if (portal === 'supplier') return '/supplier';
  if (portal === 'delivery') return '/delivery';
  if (portal === 'shop') return '/shop';
  return '/';
}
