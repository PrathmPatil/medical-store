import { useEffect, useState } from 'react';
import { api } from './api';

export type RuntimeStatus = {
  mode: 'offline' | 'online' | 'syncing' | 'local_only';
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

const defaultStatus: RuntimeStatus = {
  mode: 'local_only',
  networkOnline: true,
  cloudReachable: false,
  messagingActive: false,
  offlineOpsAllowed: true,
  syncEnabled: false,
  pendingOutbox: 0,
  pendingChat: 0,
  pendingAudit: 0,
};

export function useCloudRuntime() {
  const [status, setStatus] = useState<RuntimeStatus>(defaultStatus);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    api<RuntimeStatus>('cloud:getRuntime')
      .then(setStatus)
      .catch(() => setStatus(defaultStatus));

    if (typeof window.api.onCloudRuntime === 'function') {
      unsub = window.api.onCloudRuntime((s) => setStatus(s as RuntimeStatus));
    }

    const poll = setInterval(() => {
      api<RuntimeStatus>('cloud:getRuntime')
        .then(setStatus)
        .catch(() => undefined);
    }, 20000);

    return () => {
      unsub?.();
      clearInterval(poll);
    };
  }, []);

  return status;
}

export function modeLabel(status: RuntimeStatus) {
  if (status.mode === 'syncing') return 'Syncing…';
  if (status.mode === 'online') return status.messagingActive ? 'Online · Messaging on' : 'Online';
  if (status.mode === 'offline') return 'Offline · Local ops OK';
  return 'Local only';
}
