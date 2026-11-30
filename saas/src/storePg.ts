import crypto from 'node:crypto';
import { Pool, type QueryResultRow } from 'pg';
import { config } from './config';

const connectionString = config.databaseUrl || '';
const pool = new Pool({
  connectionString,
  ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
});

type PushOp = {
  operationId: string;
  type: string;
  occurredAt: string;
  payload: Record<string, unknown>;
};

function shopCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[bytes[i] % alphabet.length];
  return code;
}

function readPayload(value: unknown) {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return {};
    }
  }
  return value ?? {};
}

export async function initCloudStore() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      shop_code TEXT UNIQUE,
      owner_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS operations (
      organization_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      type TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      payload JSONB NOT NULL,
      status TEXT NOT NULL,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (organization_id, operation_id)
    );
    CREATE TABLE IF NOT EXISTS changes (
      id BIGSERIAL PRIMARY KEY,
      organization_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      change_type TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_changes_org_id ON changes (organization_id, id);
    CREATE TABLE IF NOT EXISTS counters (
      organization_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      label TEXT,
      last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (organization_id, device_id)
    );
  `);
}

async function rememberCounter(organizationId: string, deviceId: string, kind: string, label?: string) {
  await pool.query(
    `INSERT INTO counters (organization_id, device_id, kind, label, last_seen)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (organization_id, device_id) DO UPDATE SET
       kind = EXCLUDED.kind,
       label = COALESCE(EXCLUDED.label, counters.label),
       last_seen = now()`,
    [organizationId, deviceId, kind || 'counter', label || null]
  );
}

export async function deviceBelongsToOrg(organizationId: string, deviceId: string) {
  const row = await pool.query(
    `SELECT 1 FROM counters WHERE organization_id = $1 AND device_id = $2 LIMIT 1`,
    [organizationId, deviceId]
  );
  return Boolean(row.rowCount);
}

export async function touchCounter(organizationId: string, deviceId: string) {
  await pool.query(
    `UPDATE counters SET last_seen = now() WHERE organization_id = $1 AND device_id = $2`,
    [organizationId, deviceId]
  );
}

export async function pushOperations(organizationId: string, deviceId: string, operations: PushOp[]) {
  const org = await pool.query(`SELECT id FROM organizations WHERE id = $1`, [organizationId]);
  if (!org.rowCount) {
    return operations.map((op) => ({
      operationId: op.operationId,
      status: 'rejected',
      reason: 'ORGANIZATION_NOT_FOUND',
    }));
  }
  if (!(await deviceBelongsToOrg(organizationId, deviceId))) {
    return operations.map((op) => ({
      operationId: op.operationId,
      status: 'rejected',
      reason: 'DEVICE_NOT_IN_SHOP',
    }));
  }
  await touchCounter(organizationId, deviceId);
  const results: Array<{ operationId: string; status: string; reason?: string | null; duplicate?: boolean }> = [];

  for (const op of operations) {
    const existing = await pool.query<{ status: string; reason: string | null }>(
      `SELECT status, reason FROM operations WHERE organization_id = $1 AND operation_id = $2`,
      [organizationId, op.operationId]
    );
    if (existing.rows[0]) {
      results.push({
        operationId: op.operationId,
        status: existing.rows[0].status,
        reason: existing.rows[0].reason,
        duplicate: true,
      });
      continue;
    }
    const stored = {
      ...op.payload,
      operationId: op.operationId,
      type: op.type,
      deviceId,
      occurredAt: op.occurredAt,
    };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO operations
           (organization_id, operation_id, device_id, type, occurred_at, payload, status)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'accepted')`,
        [organizationId, op.operationId, deviceId, op.type, op.occurredAt, JSON.stringify(stored)]
      );
      await client.query(
        `INSERT INTO changes (organization_id, device_id, operation_id, change_type, payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [organizationId, deviceId, op.operationId, op.type, JSON.stringify(stored)]
      );
      await client.query('COMMIT');
      results.push({ operationId: op.operationId, status: 'accepted' });
    } catch (err) {
      await client.query('ROLLBACK');
      const again = await pool.query<{ status: string; reason: string | null }>(
        `SELECT status, reason FROM operations WHERE organization_id = $1 AND operation_id = $2`,
        [organizationId, op.operationId]
      );
      if (again.rows[0]) {
        results.push({
          operationId: op.operationId,
          status: again.rows[0].status,
          reason: again.rows[0].reason,
          duplicate: true,
        });
      } else {
        results.push({
          operationId: op.operationId,
          status: 'rejected',
          reason: err instanceof Error ? err.message : 'Store write failed',
        });
      }
    } finally {
      client.release();
    }
  }
  return results;
}

export async function pullChanges(organizationId: string, cursor: number, deviceId: string, limit = 200) {
  const result = await pool.query<{ id: string; device_id: string; change_type: string; payload: unknown }>(
    `SELECT id, device_id, change_type, payload
     FROM changes
     WHERE organization_id = $1 AND id > $2
     ORDER BY id ASC
     LIMIT $3`,
    [organizationId, cursor, limit]
  );
  let nextCursor = cursor;
  const changes: Array<{ cursorId: number; changeType: string; payload: unknown }> = [];
  for (const row of result.rows) {
    nextCursor = Number(row.id);
    if (deviceId && row.device_id === deviceId) continue;
    changes.push({ cursorId: Number(row.id), changeType: row.change_type, payload: readPayload(row.payload) });
  }
  return { nextCursor, hasMore: result.rows.length === limit, changes };
}

export async function syncStatus(organizationId: string) {
  const last = await pool.query<{ id: string }>(
    `SELECT COALESCE(MAX(id), 0) AS id FROM changes WHERE organization_id = $1`,
    [organizationId]
  );
  const ops = await pool.query<{ c: string }>(
    `SELECT COUNT(*) AS c FROM operations WHERE organization_id = $1`,
    [organizationId]
  );
  return {
    lastServerCursor: Number(last.rows[0]?.id || 0),
    operationCount: Number(ops.rows[0]?.c || 0),
    pendingServerJobs: 0,
    conflictsOpen: 0,
  };
}

export async function provisionMedicalShop(input: {
  name: string;
  ownerName?: string;
  storeCode?: string;
}) {
  const name = input.name.trim() || 'Medical shop';
  let code = shopCode();
  for (let i = 0; i < 5; i++) {
    const taken = await pool.query(`SELECT id FROM organizations WHERE shop_code = $1`, [code]);
    if (!taken.rowCount) break;
    code = shopCode();
  }
  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO organizations (id, name, shop_code, owner_name) VALUES ($1, $2, $3, $4)`,
    [id, name, code, input.ownerName?.trim() || null]
  );
  return {
    organizationId: id,
    shopCode: code,
    name,
    storeCode: input.storeCode?.trim() || null,
  };
}

export async function registerMedicalShop(input: {
  name: string;
  deviceId: string;
  kind?: string;
  ownerName?: string;
}) {
  const provisioned = await provisionMedicalShop({
    name: input.name,
    ownerName: input.ownerName,
  });
  await rememberCounter(
    provisioned.organizationId,
    input.deviceId,
    input.kind || 'desktop',
    'Medical owner'
  );
  return {
    organizationId: provisioned.organizationId,
    shopCode: provisioned.shopCode,
    name: provisioned.name,
  };
}

export async function joinMedicalShop(input: {
  shopCode: string;
  deviceId: string;
  kind?: string;
  label?: string;
}) {
  const code = input.shopCode.trim().toUpperCase();
  const org = await pool.query<{ id: string; name: string; shop_code: string }>(
    `SELECT id, name, shop_code FROM organizations WHERE shop_code = $1`,
    [code]
  );
  const row = org.rows[0];
  if (!row) return null;
  await rememberCounter(row.id, input.deviceId, input.kind || 'counter', input.label || 'Shop counter');
  return { organizationId: row.id, shopCode: row.shop_code, name: row.name };
}

export async function ownerSnapshot() {
  const shops = await pool.query(
    `SELECT o.id, o.name, o.shop_code, o.owner_name, o.created_at,
            (SELECT COUNT(*) FROM counters c WHERE c.organization_id = o.id) AS counters,
            (SELECT COUNT(*) FROM operations op WHERE op.organization_id = o.id AND op.type = 'sale.create') AS sales,
            (SELECT COUNT(*) FROM operations op WHERE op.organization_id = o.id AND op.type = 'delivery.event') AS deliveries
     FROM organizations o
     WHERE o.shop_code IS NOT NULL
     ORDER BY o.created_at DESC`
  );
  const counters = await pool.query(
    `SELECT c.organization_id, o.name AS shop_name, o.shop_code, c.device_id, c.kind, c.label, c.last_seen
     FROM counters c
     JOIN organizations o ON o.id = c.organization_id
     ORDER BY c.last_seen DESC`
  );
  const activity = await pool.query<QueryResultRow>(
    `SELECT organization_id, device_id, type, payload, created_at
     FROM operations
     WHERE type IN ('sale.create', 'sale.void', 'delivery.event')
     ORDER BY created_at DESC
     LIMIT 50`
  );
  return {
    shops: shops.rows,
    counters: counters.rows,
    activity: activity.rows.map((row) => ({
      organizationId: row.organization_id,
      deviceId: row.device_id,
      type: row.type,
      createdAt: row.created_at,
      payload: readPayload(row.payload),
    })),
  };
}

export async function cloudHealth() {
  try {
    await pool.query('SELECT 1');
    return { ok: true as const, database: 'up' as const, engine: 'postgres' };
  } catch (err) {
    return {
      ok: false as const,
      database: 'down' as const,
      engine: 'postgres',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
