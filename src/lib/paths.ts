import { useAuth } from './auth';
import { normalizeRole } from './roles';

/** Prefix for shop routes (`/shop`) vs admin routes (``). */
export function useAppBase() {
  const { user } = useAuth();
  return normalizeRole(user?.role || '') === 'shop' ? '/shop' : '';
}
