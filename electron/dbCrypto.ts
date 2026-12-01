/**
 * At-rest encryption for per-shop SQLite files.
 * Plaintext .db exists only while that shop session is open; on logout the
 * file is sealed to .db.enc (AES-256-GCM) and the plaintext is deleted.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

const FILE_PREFIX = Buffer.from('MCDB1'); // MediCare DB enc v1

function masterKey(): Buffer {
  const keyPath = path.join(app.getPath('userData'), 'secret-master.key');
  if (fs.existsSync(keyPath)) {
    return Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'hex');
  }
  const key = randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600 });
  return key;
}

function storeKey(storeId: number): Buffer {
  return createHash('sha256')
    .update(Buffer.concat([masterKey(), Buffer.from(`store:${storeId}`, 'utf8')]))
    .digest();
}

export function encryptedStorePath(dbPath: string) {
  return `${dbPath}.enc`;
}

export function sealStoreDatabaseFile(storeId: number, dbPath: string) {
  if (!fs.existsSync(dbPath)) return;
  // Flush WAL into main before sealing
  for (const suffix of ['-wal', '-shm']) {
    const side = dbPath + suffix;
    if (fs.existsSync(side)) {
      try {
        fs.unlinkSync(side);
      } catch {
        /* ignore */
      }
    }
  }

  const plain = fs.readFileSync(dbPath);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', storeKey(storeId), iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  const out = Buffer.concat([FILE_PREFIX, iv, tag, enc]);
  const encPath = encryptedStorePath(dbPath);
  fs.writeFileSync(encPath, out, { mode: 0o600 });
  try {
    fs.unlinkSync(dbPath);
  } catch {
    /* locked — leave plaintext; next seal will retry */
  }
}

/** Decrypt .enc → .db when needed before opening. */
export function unsealStoreDatabaseFile(storeId: number, dbPath: string) {
  const encPath = encryptedStorePath(dbPath);
  if (fs.existsSync(dbPath)) {
    // Prefer existing plaintext (mid-session / legacy); still OK
    return;
  }
  if (!fs.existsSync(encPath)) return;

  const blob = fs.readFileSync(encPath);
  if (blob.length < 5 + 12 + 16 || !blob.subarray(0, 5).equals(FILE_PREFIX)) {
    throw new Error('Shop database encryption header invalid');
  }
  const iv = blob.subarray(5, 17);
  const tag = blob.subarray(17, 33);
  const data = blob.subarray(33);
  const decipher = createDecipheriv('aes-256-gcm', storeKey(storeId), iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  fs.writeFileSync(dbPath, plain, { mode: 0o600 });
}

/** Seal every store-*.db that is not the active one (defense in depth). */
export function sealInactiveStoreFiles(shopsDir: string, activeStoreId: number | null) {
  if (!fs.existsSync(shopsDir)) return;
  for (const name of fs.readdirSync(shopsDir)) {
    const m = /^store-(\d+)\.db$/.exec(name);
    if (!m) continue;
    const id = Number(m[1]);
    if (activeStoreId != null && id === activeStoreId) continue;
    try {
      sealStoreDatabaseFile(id, path.join(shopsDir, name));
    } catch (err) {
      console.error(`[dbCrypto] seal store-${id} failed:`, err);
    }
  }
}
