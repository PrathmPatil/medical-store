import * as sqlite from './store';

function postgresEnabled() {
  return Boolean(process.env.DATABASE_URL);
}

async function pg() {
  return import('./storePg.js');
}

export async function initCloudStore() {
  if (!postgresEnabled()) return;
  const store = await pg();
  await store.initCloudStore();
}

export function usesPostgres() {
  return postgresEnabled();
}

export async function pushOperations(
  ...args: Parameters<typeof sqlite.pushOperations>
) {
  if (!postgresEnabled()) return sqlite.pushOperations(...args);
  const store = await pg();
  return store.pushOperations(...args);
}

export async function pullChanges(...args: Parameters<typeof sqlite.pullChanges>) {
  if (!postgresEnabled()) return sqlite.pullChanges(...args);
  const store = await pg();
  return store.pullChanges(...args);
}

export async function syncStatus(...args: Parameters<typeof sqlite.syncStatus>) {
  if (!postgresEnabled()) return sqlite.syncStatus(...args);
  const store = await pg();
  return store.syncStatus(...args);
}

export async function provisionMedicalShop(...args: Parameters<typeof sqlite.provisionMedicalShop>) {
  if (!postgresEnabled()) return sqlite.provisionMedicalShop(...args);
  const store = await pg();
  return store.provisionMedicalShop(...args);
}

export async function registerMedicalShop(...args: Parameters<typeof sqlite.registerMedicalShop>) {
  if (!postgresEnabled()) return sqlite.registerMedicalShop(...args);
  const store = await pg();
  return store.registerMedicalShop(...args);
}

export async function joinMedicalShop(...args: Parameters<typeof sqlite.joinMedicalShop>) {
  if (!postgresEnabled()) return sqlite.joinMedicalShop(...args);
  const store = await pg();
  return store.joinMedicalShop(...args);
}

export async function deviceBelongsToOrg(...args: Parameters<typeof sqlite.deviceBelongsToOrg>) {
  if (!postgresEnabled()) return sqlite.deviceBelongsToOrg(...args);
  const store = await pg();
  return store.deviceBelongsToOrg(...args);
}

export async function ownerSnapshot() {
  if (!postgresEnabled()) return sqlite.ownerSnapshot();
  const store = await pg();
  return store.ownerSnapshot();
}

export async function cloudHealth() {
  if (!postgresEnabled()) return sqlite.cloudHealth();
  const store = await pg();
  return store.cloudHealth();
}
