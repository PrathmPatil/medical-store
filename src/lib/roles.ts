export type AppRole =
  | 'admin'
  | 'shop'
  | 'supplier'
  | 'delivery'
  | 'pharmacist'
  | 'inventory'
  | 'accountant'
  | 'platform_owner';

export function normalizeRole(role: string): AppRole {
  if (role === 'cashier') return 'shop';
  return role as AppRole;
}

export function portalForRole(
  role: string
): 'platform' | 'admin' | 'shop' | 'supplier' | 'delivery' {
  const r = normalizeRole(role);
  if (r === 'platform_owner') return 'platform';
  if (r === 'supplier') return 'supplier';
  if (r === 'delivery') return 'delivery';
  if (r === 'admin') return 'admin';
  return 'shop';
}

export function homePathForRole(role: string) {
  const portal = portalForRole(role);
  if (portal === 'platform') return '/platform';
  if (portal === 'supplier') return '/supplier';
  if (portal === 'delivery') return '/delivery';
  if (portal === 'shop') return '/shop';
  return '/';
}

export function roleLabel(role: string) {
  const r = normalizeRole(role);
  if (r === 'platform_owner') return 'Application owner';
  if (r === 'admin') return 'Medical owner';
  if (r === 'shop') return 'Shop counter';
  if (r === 'pharmacist') return 'Pharmacist';
  if (r === 'inventory') return 'Inventory Manager';
  if (r === 'accountant') return 'Accountant';
  if (r === 'supplier') return 'Supplier';
  if (r === 'delivery') return 'Delivery';
  return role;
}

export function canManageCatalog(role?: string) {
  const r = normalizeRole(role || '');
  return r === 'admin' || r === 'inventory';
}

export function canManagePurchases(role?: string) {
  const r = normalizeRole(role || '');
  return r === 'admin' || r === 'inventory';
}

export function canViewReports(role?: string) {
  const r = normalizeRole(role || '');
  return r === 'admin' || r === 'accountant';
}

export function canManageSettings(role?: string) {
  return normalizeRole(role || '') === 'admin';
}

/** Shop counters and delivery can open device settings to join a shop code. */
export function canAccessDeviceSettings(role?: string) {
  const r = normalizeRole(role || '');
  return (
    r === 'admin' ||
    r === 'shop' ||
    r === 'delivery' ||
    r === 'pharmacist' ||
    r === 'inventory' ||
    r === 'accountant'
  );
}

export function settingsPathForRole(role?: string) {
  const portal = portalForRole(role || '');
  if (portal === 'shop') return '/shop/settings';
  if (portal === 'delivery') return '/delivery/settings';
  return '/settings';
}
