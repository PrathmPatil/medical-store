/**
 * Desktop ↔ SaaS bridge — offline-first.
 * Offline: all local ops continue; tasks/messages queue in outbox.
 * Online: backup pending tasks + audit logs, then enable cloud messaging.
 */
import { randomUUID } from 'node:crypto';
import { BrowserWindow, net } from 'electron';
import { CENTRAL_API_URL, SYNC_API_TOKEN } from './central';
import { getLocalDb } from './db';
import { applyPendingInbox } from './inboxApply';
import { enqueueShopDirectoryForSync } from './syncDirectory';

export type SyncOperationType =
  | 'sale.create'
  | 'sale.void'
  | 'purchase.receive'
  | 'stock.adjust'
  | 'return.create'
  | 'delivery.event'
  | 'chat.send'
  | 'audit.backup'
  | 'user.upsert'
  | 'medicine.upsert'
  | 'customer.upsert'
  | 'supplier.upsert'
  | 'batch.upsert';

export type ConnectivityMode = 'offline' | 'online' | 'syncing' | 'local_only';

export type RuntimeStatus = {
  mode: ConnectivityMode;
  networkOnline: boolean;
  cloudReachable: boolean;
  messagingActive: boolean;
  offlineOpsAllowed: true;
  syncEnabled: boolean;
  apiBaseUrl?: string;
  pendingOutbox: number;
  pendingChat: number;
  pendingAudit: number;
  deviceId?: string;
  lastSyncAt?: string | null;
  lastError?: string | null;
  organizationName?: string;
};

type TenantRow = {
  organization_code: string;
  organization_name: string;
  sync_enabled: number;
  api_base_url?: string;
  device_id?: string;
  cloud_organization_id?: string;
  last_pull_cursor: number;
  last_audit_sync_id?: number;
  last_online_at?: string | null;
  last_sync_at?: string | null;
  messaging_active?: number;
  last_sync_error?: string | null;
};

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let syncInFlight = false;
let lastCloudReachable = false;
let lastError: string | null = null;

const SCAFFOLD_ORG = '00000000-0000-4000-8000-000000000001';

export function getLocalTenant(): TenantRow | undefined {
  return getLocalDb().prepare(`SELECT * FROM local_tenant WHERE id = 1`).get() as TenantRow | undefined;
}

export function ensureDeviceId() {
  const db = getLocalDb();
  const row = getLocalTenant();
  if (row?.device_id) return row.device_id;
  const id = `dev_${randomUUID()}`;
  db.prepare(`UPDATE local_tenant SET device_id = ?, updated_at = datetime('now','localtime') WHERE id = 1`).run(
    id
  );
  return id;
}

function getSetting(key: string, fallback = '') {
  const row = getLocalDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? fallback;
}

function cloudHeaders(tenant: TenantRow, correlation: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-correlation-id': correlation,
    'x-organization-id': tenant.cloud_organization_id || SCAFFOLD_ORG,
    'x-device-id': tenant.device_id || ensureDeviceId(),
  };
  // Prefer settings, then env — required by SaaS in production
  const bearer = getSetting('sync_api_token') || process.env.SYNC_API_TOKEN || SYNC_API_TOKEN;
  const deviceSecret = getSetting('sync_device_secret') || process.env.SYNC_DEVICE_SECRET || '';
  if (bearer.trim()) headers.authorization = `Bearer ${bearer.trim()}`;
  if (deviceSecret.trim()) headers['x-device-secret'] = deviceSecret.trim();
  return headers;
}

export function enqueueSyncOperation(
  type: SyncOperationType,
  payload: Record<string, unknown>,
  preferredOperationId?: string
) {
  const operationId =
    preferredOperationId ||
    (typeof payload.operationId === 'string' ? payload.operationId : randomUUID());
  getLocalDb()
    .prepare(
      `INSERT INTO sync_outbox (operation_id, operation_type, payload, status)
       VALUES (?, ?, ?, 'pending')
       ON CONFLICT(operation_id) DO NOTHING`
    )
    .run(operationId, type, JSON.stringify(payload));
  return operationId;
}

export function listPendingOutbox(limit = 100) {
  return getLocalDb()
    .prepare(
      `SELECT * FROM sync_outbox WHERE status IN ('pending','rejected') ORDER BY id ASC LIMIT ?`
    )
    .all(limit) as Array<{
    id: number;
    operation_id: string;
    operation_type: string;
    payload: string;
    status: string;
    attempts: number;
  }>;
}

function countPending(type?: string) {
  if (type) {
    const row = getLocalDb()
      .prepare(
        `SELECT COUNT(*) as c FROM sync_outbox
         WHERE status IN ('pending','rejected') AND operation_type = ?`
      )
      .get(type) as { c: number };
    return row.c;
  }
  const row = getLocalDb()
    .prepare(`SELECT COUNT(*) as c FROM sync_outbox WHERE status IN ('pending','rejected')`)
    .get() as { c: number };
  return row.c;
}

function countUnsyncedAudit() {
  const tenant = getLocalTenant();
  const lastId = tenant?.last_audit_sync_id || 0;
  try {
    const row = getLocalDb()
      .prepare(`SELECT COUNT(*) as c FROM audit_events WHERE id > ?`)
      .get(lastId) as { c: number };
    return row.c;
  } catch {
    return 0;
  }
}

/** Queue unsynced audit / task logs for cloud backup when online */
export function enqueueAuditBackupBatch(limit = 200) {
  const tenant = getLocalTenant();
  const lastId = tenant?.last_audit_sync_id || 0;
  let events: Array<Record<string, unknown>> = [];
  try {
    events = getLocalDb()
      .prepare(
        `SELECT id, actor_id, actor_username, action, entity, entity_id, detail, occurred_at
         FROM audit_events WHERE id > ? ORDER BY id ASC LIMIT ?`
      )
      .all(lastId, limit) as Array<Record<string, unknown>>;
  } catch {
    return null;
  }
  if (!events.length) return null;

  const maxId = Number(events[events.length - 1].id);
  const operationId = `audit_backup_${lastId}_${maxId}`;
  enqueueSyncOperation(
    'audit.backup',
    {
      fromId: lastId,
      toId: maxId,
      events,
      operationId,
    },
    operationId
  );
  return { operationId, count: events.length, toId: maxId };
}

function isLocalServer(url: string) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(url.replace(/\/$/, ''));
}

export async function probeCloudReachable(): Promise<boolean> {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) return false;
  // The shop hub is on this PC. It stays reachable with no internet.
  if (!isLocalServer(tenant.api_base_url) && !net.isOnline()) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(`${tenant.api_base_url.replace(/\/$/, '')}/health`, {
      signal: ctrl.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function pushOutboxToCloud() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Cloud sync is not enabled. Set API URL in Settings → Cloud.' };
  }
  const deviceId = ensureDeviceId();
  const pending = listPendingOutbox();
  if (!pending.length) return { ok: true as const, pushed: 0, results: [] as Array<{ operationId: string; status: string }> };

  const body = {
    deviceId,
    operations: pending.map((p) => ({
      operationId: p.operation_id,
      type: p.operation_type,
      occurredAt: new Date().toISOString(),
      payload: JSON.parse(p.payload),
    })),
  };

  const res = await fetch(`${tenant.api_base_url.replace(/\/$/, '')}/api/v1/sync/push`, {
    method: 'POST',
    headers: cloudHeaders(tenant, `desktop_push_${Date.now()}`),
    body: JSON.stringify(body),
  });

  const json = (await res.json()) as {
    results?: Array<{ operationId: string; status: string; reason?: string }>;
    error?: string;
  };

  if (!res.ok) {
    lastError = json.error || `HTTP ${res.status}`;
    return { ok: false as const, error: lastError };
  }

  const db = getLocalDb();
  const upd = db.prepare(
    `UPDATE sync_outbox SET status = ?, last_error = ?, server_response = ?, attempts = attempts + 1,
     updated_at = datetime('now','localtime') WHERE operation_id = ?`
  );
  let maxAuditId = tenant.last_audit_sync_id || 0;
  for (const r of json.results || []) {
    const status =
      r.status === 'accepted'
        ? 'accepted'
        : r.status === 'rejected'
          ? 'rejected'
          : r.status === 'conflict'
            ? 'conflict'
            : 'review_required';
    upd.run(status, r.reason || null, JSON.stringify(r), r.operationId);
    if (status === 'accepted') {
      db.prepare(`UPDATE sales SET sync_status = 'synced' WHERE operation_id = ?`).run(r.operationId);
    }

    // Advance audit cursor when backup batch is acknowledged
    if (status === 'accepted' || status === 'review_required') {
      const row = pending.find((p) => p.operation_id === r.operationId);
      if (row?.operation_type === 'audit.backup') {
        try {
          const payload = JSON.parse(row.payload) as { toId?: number };
          if (payload.toId && payload.toId > maxAuditId) maxAuditId = payload.toId;
        } catch {
          /* ignore */
        }
      }
    }
  }

  db.prepare(
    `UPDATE local_tenant SET
       last_audit_sync_id = ?,
       last_sync_at = datetime('now','localtime'),
       last_sync_error = NULL,
       updated_at = datetime('now','localtime')
     WHERE id = 1`
  ).run(maxAuditId);
  lastError = null;

  return { ok: true as const, pushed: pending.length, results: json.results || [] };
}

export async function pullFromCloud() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Cloud sync is not enabled. Set API URL in Settings → Cloud.' };
  }
  const deviceId = ensureDeviceId();
  const headers = cloudHeaders(tenant, `desktop_pull_${Date.now()}`);
  (headers as Record<string, string>)['x-device-id'] = deviceId;

  const db = getLocalDb();
  const ins = db.prepare(
    `INSERT INTO sync_inbox (cursor_id, change_type, payload, applied)
     VALUES (?, ?, ?, 0)
     ON CONFLICT(cursor_id) DO NOTHING`
  );

  let cursor = tenant.last_pull_cursor || 0;
  let pulled = 0;
  for (let page = 0; page < 20; page++) {
    const url = `${tenant.api_base_url.replace(/\/$/, '')}/api/v1/sync/pull?cursor=${cursor}`;
    const res = await fetch(url, { headers });
    const json = (await res.json()) as {
      nextCursor?: number;
      hasMore?: boolean;
      changes?: Array<{ cursorId: number; changeType: string; payload: unknown }>;
      error?: string;
    };
    if (!res.ok) {
      lastError = json.error || `HTTP ${res.status}`;
      return { ok: false as const, error: lastError };
    }
    for (const c of json.changes || []) {
      ins.run(c.cursorId, c.changeType, JSON.stringify(c.payload ?? {}));
    }
    pulled += (json.changes || []).length;
    if (typeof json.nextCursor === 'number') {
      cursor = json.nextCursor;
      db.prepare(
        `UPDATE local_tenant SET last_pull_cursor = ?, updated_at = datetime('now','localtime') WHERE id = 1`
      ).run(cursor);
    }
    if (!json.hasMore) break;
  }

  applyPendingInbox();
  return {
    ok: true as const,
    pulled,
    nextCursor: cursor,
  };
}

/** Flush pending chat ops and notify cloud messaging channel when online */
export async function startMessagingCommunication() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Sync not enabled' };
  }

  const pendingChat = listPendingOutbox(100).filter((p) => p.operation_type === 'chat.send');
  for (const msg of pendingChat) {
    try {
      const payload = JSON.parse(msg.payload) as {
        body?: string;
        phone?: string;
        channel?: string;
      };
      if (payload.phone && payload.body) {
        await fetch(`${tenant.api_base_url.replace(/\/$/, '')}/api/v1/notifications/send`, {
          method: 'POST',
          headers: cloudHeaders(tenant, `msg_${msg.operation_id}`),
          body: JSON.stringify({
            channel: payload.channel || 'whatsapp',
            to: payload.phone,
            body: payload.body,
          }),
        });
      }
    } catch {
      /* stub may fail — outbox still pushed via sync */
    }
  }

  getLocalDb()
    .prepare(
      `UPDATE local_tenant SET messaging_active = 1, last_online_at = datetime('now','localtime'),
       updated_at = datetime('now','localtime') WHERE id = 1`
    )
    .run();

  return { ok: true as const, queuedMessages: pendingChat.length };
}

export function setMessagingInactive() {
  try {
    getLocalDb()
      .prepare(
        `UPDATE local_tenant SET messaging_active = 0, updated_at = datetime('now','localtime') WHERE id = 1`
      )
      .run();
  } catch {
    /* ignore */
  }
}

/**
 * When the system comes online: backup task/audit logs, push outbox, pull, start messaging.
 * Offline ops stay available the whole time (offlineOpsAllowed = true).
 */
export async function runOnlineSyncCycle(reason = 'reconnect') {
  if (syncInFlight) {
    return { ok: false as const, error: 'Sync already running' };
  }
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Cloud sync is not enabled' };
  }

  syncInFlight = true;
  broadcastRuntime();
  try {
    enqueueShopDirectoryForSync();
    enqueueAuditBackupBatch();
    const push = await pushOutboxToCloud();
    if (!push.ok) {
      lastError = push.error;
      getLocalDb()
        .prepare(
          `UPDATE local_tenant SET last_sync_error = ?, messaging_active = 0,
           updated_at = datetime('now','localtime') WHERE id = 1`
        )
        .run(push.error);
      return push;
    }
    await pullFromCloud();
    await startMessagingCommunication();
    lastError = null;
    return {
      ok: true as const,
      reason,
      pushed: push.pushed,
      messagingStarted: true,
    };
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Sync failed';
    setMessagingInactive();
    return { ok: false as const, error: lastError };
  } finally {
    syncInFlight = false;
    broadcastRuntime();
  }
}

export function getRuntimeStatus(): RuntimeStatus {
  const tenant = getLocalTenant();
  const syncEnabled = !!tenant?.sync_enabled && !!tenant?.api_base_url;
  const networkOnline = net.isOnline();
  const messagingActive = !!tenant?.messaging_active && lastCloudReachable;
  let mode: ConnectivityMode = 'local_only';
  if (syncEnabled) {
    if (syncInFlight) mode = 'syncing';
    else if (lastCloudReachable && networkOnline) mode = 'online';
    else mode = 'offline';
  }

  return {
    mode,
    networkOnline,
    cloudReachable: lastCloudReachable,
    messagingActive,
    offlineOpsAllowed: true,
    syncEnabled,
    apiBaseUrl: tenant?.api_base_url,
    pendingOutbox: countPending(),
    pendingChat: countPending('chat.send'),
    pendingAudit: countUnsyncedAudit(),
    deviceId: tenant?.device_id,
    lastSyncAt: tenant?.last_sync_at ?? null,
    lastError: lastError || tenant?.last_sync_error || null,
    organizationName: tenant?.organization_name,
  };
}

export function broadcastRuntime() {
  const status = getRuntimeStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('cloud:runtime', status);
  }
  return status;
}

export async function tickConnectivity() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    if (lastCloudReachable) {
      lastCloudReachable = false;
      setMessagingInactive();
      broadcastRuntime();
    }
    return getRuntimeStatus();
  }

  const reachable = await probeCloudReachable();
  const wasOnline = lastCloudReachable;
  lastCloudReachable = reachable;

  if (!wasOnline && reachable) {
    // Came online → backup tasks/logs + start messaging
    await runOnlineSyncCycle('went_online');
  } else if (wasOnline && !reachable) {
    setMessagingInactive();
    broadcastRuntime();
  } else if (reachable && countPending() > 0 && !syncInFlight) {
    // Stay online with pending work
    await runOnlineSyncCycle('pending_flush');
  } else {
    broadcastRuntime();
  }

  return getRuntimeStatus();
}

export function startConnectivityMonitor(intervalMs = 15000) {
  if (monitorTimer) return;
  void tickConnectivity();
  monitorTimer = setInterval(() => {
    void tickConnectivity();
  }, intervalMs);
}

export function stopConnectivityMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
}

async function bindShop(path: string, body: Record<string, unknown>) {
  const res = await fetch(`${CENTRAL_API_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    error?: string;
    organizationId?: string;
    shopCode?: string;
    name?: string;
  };
  if (!res.ok || !json.organizationId || !json.shopCode) {
    return { ok: false as const, error: json.error || `HTTP ${res.status}` };
  }
  getLocalDb()
    .prepare(
      `UPDATE local_tenant SET
         cloud_organization_id = ?,
         shop_code = ?,
         organization_name = ?,
         api_base_url = ?,
         sync_enabled = 1,
         updated_at = datetime('now','localtime')
       WHERE id = 1`
    )
    .run(json.organizationId, json.shopCode, json.name || 'Medical shop', CENTRAL_API_URL);
  ensureDeviceId();
  enqueueShopDirectoryForSync();
  void runOnlineSyncCycle('joined_shop');
  return { ok: true as const, organizationId: json.organizationId, shopCode: json.shopCode, name: json.name };
}

/** Medical owner: create this client on the one server and receive a shop code for counters. */
export async function registerMedicalShop() {
  const tenant = getLocalTenant();
  const deviceId = ensureDeviceId();
  return bindShop('/api/v1/owner/register-shop', {
    name: tenant?.organization_name || 'Medical shop',
    deviceId,
    kind: 'desktop',
    ownerName: tenant?.organization_name,
  });
}

/** Shop counter or delivery device: join a medical owner with their shop code. */
export async function joinMedicalShop(shopCode: string) {
  const deviceId = ensureDeviceId();
  return bindShop('/api/v1/owner/join-shop', {
    shopCode,
    deviceId,
    kind: 'desktop',
    label: 'Shop counter',
  });
}

export function updateCloudSettings(input: {
  sync_enabled?: boolean;
  api_base_url?: string;
  cloud_organization_id?: string;
}) {
  const db = getLocalDb();
  const cur = getLocalTenant();
  const syncEnabled =
    input.sync_enabled !== undefined ? (input.sync_enabled ? 1 : 0) : cur?.sync_enabled || 0;
  db.prepare(
    `UPDATE local_tenant SET
       sync_enabled = ?,
       api_base_url = ?,
       cloud_organization_id = ?,
       updated_at = datetime('now','localtime')
     WHERE id = 1`
  ).run(
    syncEnabled,
    input.api_base_url !== undefined ? input.api_base_url || null : cur?.api_base_url ?? null,
    input.cloud_organization_id !== undefined
      ? input.cloud_organization_id || null
      : cur?.cloud_organization_id ?? null
  );
  if (syncEnabled) ensureDeviceId();
  else setMessagingInactive();
  void tickConnectivity();
  return getLocalTenant();
}

export function listFeatureFlags() {
  return getLocalDb().prepare(`SELECT * FROM cloud_feature_flags ORDER BY feature_key`).all();
}
