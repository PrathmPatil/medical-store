/** One server for the application owner, every medical owner, their counters, and delivery. */
export const CENTRAL_API_URL = (
  process.env.CENTRAL_API_URL || 'https://medical-store-api-i4zq.onrender.com'
).replace(/\/$/, '');

/**
 * Secrets must come from environment / secure settings — never hardcode production keys.
 * Empty means cloud owner/sync features stay disabled (fail closed).
 */
export const PLATFORM_OWNER_KEY = (process.env.PLATFORM_OWNER_KEY || '').trim();
export const SYNC_API_TOKEN = (process.env.SYNC_API_TOKEN || '').trim();

export const APP_BRAND = 'PharmaCounter';
export const APP_TAGLINE = 'Medical Store Management';
