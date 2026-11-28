import { modeLabel, useCloudRuntime } from '../lib/connectivity';

export default function ConnectivityBanner() {
  const status = useCloudRuntime();
  const label = modeLabel(status);
  const pending =
    status.pendingOutbox + (status.mode === 'offline' ? status.pendingAudit : 0);

  let tone = 'conn-local';
  if (status.mode === 'online') tone = 'conn-online';
  else if (status.mode === 'offline') tone = 'conn-offline';
  else if (status.mode === 'syncing') tone = 'conn-syncing';

  return (
    <div className={`connectivity-banner ${tone}`} title={status.lastError || undefined}>
      <span className="conn-dot" aria-hidden />
      <span>{label}</span>
      {pending > 0 && <span className="conn-pending">{pending} queued</span>}
      {status.offlineOpsAllowed && status.mode === 'offline' && (
        <span className="conn-hint">Billing, stock, local chat still work</span>
      )}
      {status.mode === 'online' && status.messagingActive && (
        <span className="conn-hint">Cloud messaging active</span>
      )}
    </div>
  );
}
