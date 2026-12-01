import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { env } from '../config/env';
import { deriveCallingKeyPair, parseCallingKeyRing, resolveCallingRootKey, type CallingKeyPair } from './calling-crypto-keys';

const parsedKeyRing = parseCallingKeyRing(env.FIELD_ENCRYPTION_KEYRING_JSON);
// Validate the configured write key at process startup rather than failing during a call/import.
resolveCallingRootKey(env.FIELD_ENCRYPTION_KEY_VERSION, env.FIELD_ENCRYPTION_KEY_VERSION, env.FIELD_ENCRYPTION_KEY, parsedKeyRing);
const keyRing = () => parsedKeyRing;
const keysFor = (version: string): CallingKeyPair => deriveCallingKeyPair(
  resolveCallingRootKey(version, env.FIELD_ENCRYPTION_KEY_VERSION, env.FIELD_ENCRYPTION_KEY, keyRing()),
  version,
);

export function encryptWithCallingKeys(value: string, version: string, keys: CallingKeyPair): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keys.encryption, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${version}.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptWithCallingKeys(value: string, resolveKeys: (version: string) => CallingKeyPair, legacyKey: string): string {
  const parts = value.split('.');
  if (parts[0] === 'v1' && parts.length === 5 && /^[0-9a-f]{2}$/.test(parts[1])) {
    const [, version, iv, tag, encrypted] = parts;
    const decipher = createDecipheriv('aes-256-gcm', resolveKeys(version).encryption, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  }
  // Read legacy values written before versioned envelopes were introduced.
  if (parts.length === 3 && parts.every(Boolean)) {
    const [iv, tag, encrypted] = parts;
    const legacyAesKey = createHash('sha256').update(legacyKey).digest();
    const decipher = createDecipheriv('aes-256-gcm', legacyAesKey, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  }
  throw new Error('Encrypted field has an unsupported format.');
}

export const encryptField = (value?: string | null): string | null => {
  if (!value) return null;
  const version = env.FIELD_ENCRYPTION_KEY_VERSION;
  return encryptWithCallingKeys(value, version, keysFor(version));
};

export const decryptField = (value?: string | null): string | null => {
  if (!value) return null;
  return decryptWithCallingKeys(value, version => keysFor(version), env.FIELD_ENCRYPTION_KEY);
};

export const mobileHash = (mobile: string): string => {
  const version = env.FIELD_ENCRYPTION_KEY_VERSION;
  const digest = createHmac('sha256', keysFor(version).hmac).update(`calling-import-mobile:${mobile}`).digest('hex');
  // Keep the existing CHAR(64) storage format while carrying an 8-bit key version.
  return `${version}${digest.slice(0, 62)}`;
};

export const maskSensitive = (value?: string | null, visible = 4) => !value ? null : `${'*'.repeat(Math.max(0, value.length - visible))}${value.slice(-visible)}`;
