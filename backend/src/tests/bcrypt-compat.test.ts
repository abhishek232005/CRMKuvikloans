import bcrypt from 'bcrypt';
import { describe, expect, it } from 'vitest';

const passwordFixture = 'Existing-Password-Fixture-2026';
const existingHashFixtures = [
  '$2a$10$QfINWX8TGJYXiYsNSDK2DutKxfiiME8J0SGqaFLhKfcR1Av4iSuJi',
  '$2b$12$LhEHPD9Ej/eLRne5t4lK0OxJZ9sZnt/ZRznlQcPAVWPLAEZbZuvea',
];

describe('bcrypt v6 compatibility', () => {
  it.each(existingHashFixtures)('compares existing bcrypt hash %s', async (hash) => {
    await expect(bcrypt.compare(passwordFixture, hash)).resolves.toBe(true);
    await expect(bcrypt.compare(`${passwordFixture}!`, hash)).resolves.toBe(false);
  });

  it('hashes new passwords and supports the existing cost 12 login path', async () => {
    const hash = await bcrypt.hash(passwordFixture, 12);

    expect(hash).toMatch(/^\$2[ab]\$12\$/);
    await expect(bcrypt.compare(passwordFixture, hash)).resolves.toBe(true);
    await expect(bcrypt.compare('wrong password', hash)).resolves.toBe(false);
  });

  it('compares Unicode passwords without changing their UTF-8 bytes', async () => {
    const password = 'पासवर्ड-🔐-ग्राहक';
    const hash = await bcrypt.hash(password, 10);

    expect(Buffer.byteLength(password, 'utf8')).toBeLessThan(72);
    await expect(bcrypt.compare(password, hash)).resolves.toBe(true);
    await expect(bcrypt.compare(`${password}!`, hash)).resolves.toBe(false);
  });

  it('preserves bcrypt 72-byte input truncation at the byte boundary', async () => {
    const exactly72Bytes = 'x'.repeat(72);
    const hash = await bcrypt.hash(exactly72Bytes, 10);

    expect(Buffer.byteLength(exactly72Bytes, 'utf8')).toBe(72);
    expect(Buffer.byteLength(`${exactly72Bytes}suffix`, 'utf8')).toBeGreaterThan(72);
    await expect(bcrypt.compare(exactly72Bytes, hash)).resolves.toBe(true);
    await expect(bcrypt.compare(`${exactly72Bytes}suffix`, hash)).resolves.toBe(true);
  });

  it('handles a multibyte character that crosses the 72-byte boundary', async () => {
    const password = `${'x'.repeat(70)}😀`;
    const hash = await bcrypt.hash(password, 10);

    expect(Buffer.byteLength(password, 'utf8')).toBe(74);
    await expect(bcrypt.compare(password, hash)).resolves.toBe(true);
  });
});
