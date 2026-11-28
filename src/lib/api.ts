export function formatMoney(n: number | null | undefined) {
  const value = Number(n || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatDate(d?: string | null) {
  if (!d) return '—';
  return d;
}

export async function api<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  if (!window.api?.invoke) {
    throw new Error('Desktop bridge not available. Please restart the app.');
  }
  return (await window.api.invoke(channel, ...args)) as T;
}
