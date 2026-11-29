import { modeLabel, useCloudRuntime } from '../lib/connectivity';

function relativeSyncTime(value?: string | null) {
  if (!value) return 'Not synced yet';
  const at = new Date(value.replace(' ', 'T'));
  const diffMs = Date.now() - at.getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'Synced just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Synced just now';
  if (mins < 60) return `Synced ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Synced ${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `Synced ${days}d ago`;
}

export default function ConnectivityBanner() {
  const status = useCloudRuntime();
  const label = modeLabel(status);
  const pending =
    status.pendingOutbox + (status.mode === 'offline' ? status.pendingAudit : 0);

  let tone = 'conn-local';
  if (status.mode === 'online') tone = 'conn-online';
  else if (status.mode === 'offline') tone = 'conn-offline';
  else if (status.mode === 'syncing') tone = 'conn-syncing';

  const icon =
    status.mode === 'syncing'
      ? '↻'
      : status.lastError
        ? '!'
        : status.mode === 'online'
          ? '✓'
          : '•';
  const subline =
    status.lastError ||
    (status.mode === 'online'
      ? relativeSyncTime(status.lastSyncAt)
      : status.mode === 'offline'
        ? 'Auto sync resumes when the server is reachable'
        : 'Offline data stays on this device');

  return (
    <div className={`connectivity-banner ${tone}`} title={status.lastError || undefined}>
      <span className="conn-icon" aria-hidden>
        {icon}
      </span>
      <span className="conn-main">
        <strong>{label}</strong>
        <span className="conn-sub">{subline}</span>
      </span>
      {pending > 0 && <span className="conn-pending">{pending} queued</span>}
      {status.offlineOpsAllowed && status.mode === 'offline' && (
        <span className="conn-hint">Billing, stock, and chat still work locally</span>
      )}
      {status.mode === 'online' && status.messagingActive && (
        <span className="conn-hint">Messages live</span>
      )}
    </div>
  );
}
