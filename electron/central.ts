/** One server for the application owner, every medical owner, their counters, and delivery. */
export const CENTRAL_API_URL = (process.env.CENTRAL_API_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
export const PLATFORM_OWNER_KEY = process.env.PLATFORM_OWNER_KEY || 'msm_owner_c4e91b27a6d0f853';
export const SYNC_API_TOKEN = process.env.SYNC_API_TOKEN || 'msm_sync_7f3c9a2e4b18d056';
