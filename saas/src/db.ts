import { Pool } from 'pg';
import { config } from './config';

export const pool = new Pool({
  connectionString: config.databaseUrl,
});

export async function query<T = unknown>(text: string, params?: unknown[]) {
  const result = await pool.query(text, params);
  return result as { rows: T[]; rowCount: number | null };
}

export async function healthCheck() {
  try {
    await pool.query('SELECT 1');
    return { ok: true as const, database: 'up' };
  } catch (err) {
    return {
      ok: false as const,
      database: 'down',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
