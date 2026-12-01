import { hkdfSync } from 'node:crypto';

export type CallingKeyPair = { encryption: Buffer; hmac: Buffer };
export type CallingKeyRing = Record<string, string>;

export function parseCallingKeyRing(value?: string): CallingKeyRing {
  if (!value?.trim()) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.some(([version, key]) => !/^[0-9a-f]{2}$/.test(version) || typeof key !== 'string' || key.length < 32)) throw new Error();
    return Object.fromEntries(entries) as CallingKeyRing;
  } catch {
    throw new Error('FIELD_ENCRYPTION_KEYRING_JSON must map two-character hex versions to keys of at least 32 characters.');
  }
}

export function deriveCallingKeyPair(rootKey: string, version: string): CallingKeyPair {
  if (!/^[0-9a-f]{2}$/.test(version) || rootKey.length < 32) throw new Error('Calling crypto key version or key length is invalid.');
  const salt = Buffer.from('kuvik-crm-calling-pii-v1', 'utf8');
  const derive = (purpose: 'aes-256-gcm' | 'mobile-hmac') => Buffer.from(hkdfSync('sha256', Buffer.from(rootKey, 'utf8'), salt, Buffer.from(`${purpose}:${version}`, 'utf8'), 32));
  return { encryption: derive('aes-256-gcm'), hmac: derive('mobile-hmac') };
}

export function resolveCallingRootKey(version: string, currentVersion: string, currentKey: string, keyRing: CallingKeyRing): string {
  const key = keyRing[version] ?? (version === currentVersion && currentVersion === '01' ? currentKey : undefined);
  if (!key || key.length < 32) throw new Error(`Calling crypto key version ${version} is unavailable.`);
  return key;
}
