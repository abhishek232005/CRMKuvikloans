import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deriveCallingKeyPair } from '../utils/calling-crypto-keys';
import { decryptField, decryptWithCallingKeys, encryptField, encryptWithCallingKeys, mobileHash } from '../utils/field-crypto';

function legacyCiphertext(value: string) {
  const root = process.env.FIELD_ENCRYPTION_KEY!;
  const key = createHash('sha256').update(root).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

describe('Calling PII encryption and HMAC key versioning', () => {
  it('writes a versioned AES-GCM envelope and round-trips call/import PII', () => {
    const ciphertext = encryptField('synthetic private value');
    expect(ciphertext).toMatch(/^v1\.01\./);
    expect(decryptField(ciphertext)).toBe('synthetic private value');
  });

  it('continues reading legacy unversioned ciphertext', () => {
    const ciphertext = legacyCiphertext('legacy staged data');
    expect(ciphertext.split('.')).toHaveLength(3);
    expect(decryptField(ciphertext)).toBe('legacy staged data');
  });

  it('uses distinct encryption and HMAC subkeys and keeps the stored HMAC column width', () => {
    const pair = deriveCallingKeyPair('a'.repeat(40), '01');
    expect(pair.encryption).not.toEqual(pair.hmac);
    expect(mobileHash('9876543210')).toHaveLength(64);
    expect(mobileHash('9876543210').startsWith('01')).toBe(true);
  });

  it('decrypts old versioned ciphertext from a retained key ring after the write key rotates', () => {
    const oldRoot = 'old-version-root-key-123456789012';
    const newRoot = 'new-version-root-key-123456789012';
    const oldCiphertext = encryptWithCallingKeys('retained old PII', '01', deriveCallingKeyPair(oldRoot, '01'));
    const ring = { '01': oldRoot, '02': newRoot };
    const decrypted = decryptWithCallingKeys(oldCiphertext, version => deriveCallingKeyPair(ring[version as keyof typeof ring], version), 'legacy-root-key-123456789012345678');
    expect(decrypted).toBe('retained old PII');
    expect(encryptWithCallingKeys('new PII', '02', deriveCallingKeyPair(ring['02'], '02'))).toMatch(/^v1\.02\./);
  });
});
