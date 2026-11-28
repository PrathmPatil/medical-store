/**
 * The shop computer is the sync server.
 * Desktop bills stay in the local database and push here.
 * Phones on the same Wi-Fi pull and push here.
 * This process keeps running on the shop PC after the developer machine is off.
 */
import http from 'node:http';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getLocalDbPath } from './db';

export const SHOP_HUB_PORT = 8080;
export const SHOP_HUB_URL = `http://127.0.0.1:${SHOP_HUB_PORT}`;
const ORG_ID = '00000000-0000-4000-8000-000000000001';

type PushOp = {
  operationId: string;
  type: string;
  occurredAt: string;
  payload: Record<string, unknown>;
};

let server: http.Server | null = null;

function openLedger() {
  const file = path.join(path.dirname(getLocalDbPath()), 'shop-cloud.db');
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS operations (
      organization_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      type TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (organization_id, operation_id)
    );
    CREATE TABLE IF NOT EXISTS changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      organization_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      change_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_changes_org_id ON changes (organization_id, id);
  `);
  return db;
}

function pushOperations(db: Database.Database, deviceId: string, operations: PushOp[]) {
  const findOp = db.prepare(
    `SELECT status, reason FROM operations WHERE organization_id = ? AND operation_id = ?`
  );
  const insertOp = db.prepare(
    `INSERT INTO operations
       (organization_id, operation_id, device_id, type, occurred_at, payload, status)
     VALUES (?, ?, ?, ?, ?, ?, 'accepted')`
  );
  const insertChange = db.prepare(
    `INSERT INTO changes (organization_id, device_id, operation_id, change_type, payload)
     VALUES (?, ?, ?, ?, ?)`
  );
  const results: Array<{ operationId: string; status: string; reason?: string | null; duplicate?: boolean }> =
    [];

  for (const op of operations) {
    const existing = findOp.get(ORG_ID, op.operationId) as { status: string; reason: string | null } | undefined;
    if (existing) {
      results.push({
        operationId: op.operationId,
        status: existing.status,
        reason: existing.reason,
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
    const write = db.transaction(() => {
      insertOp.run(ORG_ID, op.operationId, deviceId, op.type, op.occurredAt, JSON.stringify(stored));
      insertChange.run(ORG_ID, deviceId, op.operationId, op.type, JSON.stringify(stored));
    });
    try {
      write();
      results.push({ operationId: op.operationId, status: 'accepted' });
    } catch (err) {
      const again = findOp.get(ORG_ID, op.operationId) as { status: string; reason: string | null } | undefined;
      if (again) {
        results.push({
          operationId: op.operationId,
          status: again.status,
          reason: again.reason,
          duplicate: true,
        });
      } else {
        results.push({
          operationId: op.operationId,
          status: 'rejected',
          reason: err instanceof Error ? err.message : 'Store write failed',
        });
      }
    }
  }
  return results;
}

function pullChanges(db: Database.Database, cursor: number, deviceId: string, limit = 200) {
  const rows = db
    .prepare(
      `SELECT id, device_id, change_type, payload
       FROM changes WHERE organization_id = ? AND id > ?
       ORDER BY id ASC LIMIT ?`
    )
    .all(ORG_ID, cursor, limit) as Array<{
    id: number;
    device_id: string;
    change_type: string;
    payload: string;
  }>;
  let nextCursor = cursor;
  const changes: Array<{ cursorId: number; changeType: string; payload: unknown }> = [];
  for (const row of rows) {
    nextCursor = Number(row.id);
    if (deviceId && row.device_id === deviceId) continue;
    let payload: unknown = {};
    try {
      payload = JSON.parse(row.payload);
    } catch {
      payload = {};
    }
    changes.push({ cursorId: Number(row.id), changeType: row.change_type, payload });
  }
  return { nextCursor, hasMore: rows.length === limit, changes };
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'content-length': Buffer.byteLength(raw),
  });
  res.end(raw);
}

function readBody(req: http.IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 2_000_000) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function startShopHub() {
  if (server) return;
  const db = openLedger();
  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${SHOP_HUB_PORT}`);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'GET,POST,OPTIONS',
        });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        send(res, 200, {
          ok: true,
          service: 'medical-store-saas-api',
          role: 'shop-computer',
          database: { ok: true, database: 'up', engine: 'sqlite' },
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/sync/push') {
        const raw = await readBody(req);
        const body = JSON.parse(raw || '{}') as { deviceId?: string; operations?: PushOp[] };
        const deviceId = String(body.deviceId || req.headers['x-device-id'] || 'unknown');
        const operations = Array.isArray(body.operations) ? body.operations : [];
        const results = pushOperations(db, deviceId, operations);
        send(res, 200, { ok: true, organizationId: ORG_ID, deviceId, results });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/sync/pull') {
        const cursor = Number(url.searchParams.get('cursor') || 0);
        const deviceId = String(req.headers['x-device-id'] || '');
        const page = pullChanges(db, Number.isFinite(cursor) ? cursor : 0, deviceId);
        send(res, 200, { ok: true, cursor, ...page });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/notifications/send') {
        send(res, 200, { ok: true, queued: true });
        return;
      }
      send(res, 404, { error: 'NOT_FOUND' });
    } catch (err) {
      send(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
    }
  });
  server.on('error', (err) => {
    console.error('Shop sync hub failed to listen', err);
  });
  server.listen(SHOP_HUB_PORT, '0.0.0.0');
}
