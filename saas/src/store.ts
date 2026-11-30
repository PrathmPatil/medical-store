import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCAFFOLD_ORG_ID } from './middleware/tenant';

const dataDir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'cloud.db');
const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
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
  CREATE TABLE IF NOT EXISTS counters (
    organization_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    label TEXT,
    last_seen TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (organization_id, device_id)
  );
`);

for (const sql of [
  `ALTER TABLE organizations ADD COLUMN shop_code TEXT`,
  `ALTER TABLE organizations ADD COLUMN owner_name TEXT`,
]) {
  try {
    db.exec(sql);
  } catch {
    /* column already exists */
  }
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_org_shop_code ON organizations (shop_code)`);

db.prepare(`INSERT OR IGNORE INTO organizations (id, name) VALUES (?, ?)`).run(
  SCAFFOLD_ORG_ID,
  'Local pharmacy'
);

export type CloudOperation = {
  operationId: string;
  type: string;
  occurredAt: string;
  payload: Record<string, unknown>;
};

export type PushResult = {
  operationId: string;
  status: string;
  reason?: string | null;
  duplicate?: boolean;
};

const findOp = db.prepare(
  `SELECT status, reason FROM operations WHERE organization_id = ? AND operation_id = ?`
);
const insertOp = db.prepare(
  `INSERT INTO operations
     (organization_id, operation_id, device_id, type, occurred_at, payload, status, reason)
   VALUES (?, ?, ?, ?, ?, ?, 'accepted', NULL)`
);
const insertChange = db.prepare(
  `INSERT INTO changes (organization_id, device_id, operation_id, change_type, payload)
   VALUES (?, ?, ?, ?, ?)`
);

export function deviceBelongsToOrg(organizationId: string, deviceId: string) {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM counters WHERE organization_id = ? AND device_id = ?`)
      .get(organizationId, deviceId)
  );
}

export function touchCounter(organizationId: string, deviceId: string) {
  db.prepare(
    `UPDATE counters SET last_seen = datetime('now') WHERE organization_id = ? AND device_id = ?`
  ).run(organizationId, deviceId);
}

export function pushOperations(organizationId: string, deviceId: string, operations: CloudOperation[]) {
  const org = db.prepare(`SELECT id FROM organizations WHERE id = ?`).get(organizationId);
  if (!org) {
    return operations.map((op) => ({
      operationId: op.operationId,
      status: 'rejected',
      reason: 'ORGANIZATION_NOT_FOUND',
    }));
  }
  if (!deviceBelongsToOrg(organizationId, deviceId)) {
    return operations.map((op) => ({
      operationId: op.operationId,
      status: 'rejected',
      reason: 'DEVICE_NOT_IN_SHOP',
    }));
  }
  touchCounter(organizationId, deviceId);
  const results: PushResult[] = [];
  for (const op of operations) {
    const existing = findOp.get(organizationId, op.operationId) as
      | { status: string; reason: string | null }
      | undefined;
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

    db.exec('BEGIN');
    try {
      insertOp.run(
        organizationId,
        op.operationId,
        deviceId,
        op.type,
        op.occurredAt,
        JSON.stringify(stored)
      );
      insertChange.run(organizationId, deviceId, op.operationId, op.type, JSON.stringify(stored));
      db.exec('COMMIT');
      results.push({ operationId: op.operationId, status: 'accepted' });
    } catch (err) {
      db.exec('ROLLBACK');
      const again = findOp.get(organizationId, op.operationId) as
        | { status: string; reason: string | null }
        | undefined;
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

export function pullChanges(organizationId: string, cursor: number, deviceId: string, limit = 200) {
  const rows = db
    .prepare(
      `SELECT id, device_id, change_type, payload
       FROM changes
       WHERE organization_id = ? AND id > ?
       ORDER BY id ASC
       LIMIT ?`
    )
    .all(organizationId, cursor, limit) as Array<{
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

  return {
    nextCursor,
    hasMore: rows.length === limit,
    changes,
  };
}

export function syncStatus(organizationId: string) {
  const last = db
    .prepare(`SELECT COALESCE(MAX(id), 0) AS id FROM changes WHERE organization_id = ?`)
    .get(organizationId) as { id: number };
  const ops = db
    .prepare(`SELECT COUNT(*) AS c FROM operations WHERE organization_id = ?`)
    .get(organizationId) as { c: number };
  return {
    lastServerCursor: Number(last?.id || 0),
    operationCount: Number(ops?.c || 0),
    pendingServerJobs: 0,
    conflictsOpen: 0,
  };
}

function shopCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) code += alphabet[bytes[i] % alphabet.length];
  return code;
}

function rememberCounter(organizationId: string, deviceId: string, kind: string, label?: string) {
  db.prepare(
    `INSERT INTO counters (organization_id, device_id, kind, label, last_seen)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(organization_id, device_id) DO UPDATE SET
       kind = excluded.kind,
       label = COALESCE(excluded.label, counters.label),
       last_seen = datetime('now')`
  ).run(organizationId, deviceId, kind || 'counter', label || null);
}

export function provisionMedicalShop(input: { name: string; ownerName?: string; storeCode?: string }) {
  const name = input.name.trim() || 'Medical shop';
  let code = shopCode();
  for (let i = 0; i < 5; i++) {
    const taken = db.prepare(`SELECT id FROM organizations WHERE shop_code = ?`).get(code);
    if (!taken) break;
    code = shopCode();
  }
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO organizations (id, name, shop_code, owner_name) VALUES (?, ?, ?, ?)`
  ).run(id, name, code, input.ownerName?.trim() || null);
  return {
    organizationId: id,
    shopCode: code,
    name,
    storeCode: input.storeCode?.trim() || null,
  };
}

export function registerMedicalShop(input: { name: string; deviceId: string; kind?: string; ownerName?: string }) {
  const provisioned = provisionMedicalShop({
    name: input.name,
    ownerName: input.ownerName,
  });
  rememberCounter(provisioned.organizationId, input.deviceId, input.kind || 'desktop', 'Medical owner');
  return {
    organizationId: provisioned.organizationId,
    shopCode: provisioned.shopCode,
    name: provisioned.name,
  };
}

export function joinMedicalShop(input: { shopCode: string; deviceId: string; kind?: string; label?: string }) {
  const code = input.shopCode.trim().toUpperCase();
  const org = db
    .prepare(`SELECT id, name, shop_code FROM organizations WHERE shop_code = ?`)
    .get(code) as { id: string; name: string; shop_code: string } | undefined;
  if (!org) return null;
  rememberCounter(org.id, input.deviceId, input.kind || 'counter', input.label || 'Shop counter');
  return { organizationId: org.id, shopCode: org.shop_code, name: org.name };
}

export function ownerSnapshot() {
  const shops = db
    .prepare(
      `SELECT o.id, o.name, o.shop_code, o.owner_name, o.created_at,
              (SELECT COUNT(*) FROM counters c WHERE c.organization_id = o.id) AS counters,
              (SELECT COUNT(*) FROM operations op WHERE op.organization_id = o.id AND op.type = 'sale.create') AS sales,
              (SELECT COUNT(*) FROM operations op WHERE op.organization_id = o.id AND op.type = 'delivery.event') AS deliveries
       FROM organizations o
       WHERE o.shop_code IS NOT NULL
       ORDER BY o.created_at DESC`
    )
    .all();
  const counters = db
    .prepare(
      `SELECT c.organization_id, o.name AS shop_name, o.shop_code, c.device_id, c.kind, c.label, c.last_seen
       FROM counters c
       JOIN organizations o ON o.id = c.organization_id
       ORDER BY c.last_seen DESC`
    )
    .all();
  const activity = db
    .prepare(
      `SELECT organization_id, device_id, type, payload, created_at
       FROM operations
       WHERE type IN ('sale.create', 'sale.void', 'delivery.event')
       ORDER BY created_at DESC
       LIMIT 50`
    )
    .all() as Array<{ payload: string; type: string; organization_id: string; device_id: string; created_at: string }>;
  return {
    shops,
    counters,
    activity: activity.map((row) => {
      let payload: unknown = {};
      try {
        payload = JSON.parse(row.payload);
      } catch {
        payload = {};
      }
      return {
        organizationId: row.organization_id,
        deviceId: row.device_id,
        type: row.type,
        createdAt: row.created_at,
        payload,
      };
    }),
  };
}

export function cloudHealth() {
  try {
    db.prepare('SELECT 1 AS ok').get();
    return { ok: true as const, database: 'up' as const, engine: 'sqlite', file: dbPath };
  } catch (err) {
    return {
      ok: false as const,
      database: 'down' as const,
      engine: 'sqlite',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
