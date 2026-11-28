import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const hashBuf = Buffer.from(hash, 'hex');
  const test = scryptSync(password, salt, 64);
  return timingSafeEqual(hashBuf, test);
}

const ENC_PREFIX = 'enc:v1:';
export const SECRET_MASK_UNCHANGED = '__SECRET_UNCHANGED__';

function getMasterKey(): Buffer {
  const keyPath = path.join(app.getPath('userData'), 'secret-master.key');
  if (fs.existsSync(keyPath)) {
    return Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'hex');
  }
  const key = randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600 });
  return key;
}

/** AES-256-GCM encrypt for secrets stored in SQLite settings. */
export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_PREFIX)) return stored; // legacy plaintext
  const parts = stored.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return '';
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = createDecipheriv('aes-256-gcm', getMasterKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function isEncryptedSecret(stored: string): boolean {
  return stored.startsWith(ENC_PREFIX);
}

/** UI-safe mask; never returns the full secret. */
export function maskSecret(stored: string): string {
  if (!stored) return '';
  const plain = isEncryptedSecret(stored) ? decryptSecret(stored) : stored;
  if (!plain) return '';
  if (plain.length <= 4) return '••••';
  return `••••••••${plain.slice(-4)}`;
}

export function prepareSecretForStorage(incoming: string, existingStored: string): string | null {
  const value = incoming ?? '';
  if (value === SECRET_MASK_UNCHANGED || value.startsWith('••••')) {
    return null; // keep existing
  }
  if (!value.trim()) return ''; // clear
  return encryptSecret(value.trim());
}
