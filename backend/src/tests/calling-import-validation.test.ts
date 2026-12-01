import { describe, expect, it } from 'vitest';
import { AppError } from '../middleware/error-handler';
import { resolveCallingImportRetry, validateMappedCallingRows, normalizeIndianMobile, importMappingSchema } from '../services/calling-import-validation';

describe('calling import validation and idempotency', () => {
  const mapping = { fullName: 'Customer Name', mobile: 'Mobile', email: 'Email' };
  const row = (rowNumber: number, values: unknown[]) => ({ row: { rowNumber }, raw: { headers: ['Customer Name', 'Mobile', 'Email'], values } });

  it('normalizes Indian numbers and rejects invalid mobile values', () => {
    expect(normalizeIndianMobile('+91 98765 43210')).toBe('9876543210');
    expect(normalizeIndianMobile('09876543210')).toBe('9876543210');
    expect(normalizeIndianMobile('12345')).toBeNull();
  });

  it('flags invalid mobile and missing required fields without exposing the raw number', () => {
    const results = validateMappedCallingRows([row(2, ['A Person', '12345', ''])], mapping);
    expect(results[0].errors).toContainEqual({ field: 'mobile', code: 'invalid_indian_mobile' });
    expect(JSON.stringify(results[0].errors)).not.toContain('12345');
    const missing = validateMappedCallingRows([row(3, ['', '', ''])], mapping);
    expect(missing[0].errors.map(issue => issue.field)).toEqual(expect.arrayContaining(['fullName', 'mobile']));
  });

  it('flags duplicate rows by repeated phone or email identity', () => {
    const results = validateMappedCallingRows([
      row(2, ['First Customer', '9876543210', 'same@example.com']),
      row(3, ['Second Customer', '+91 9876543210', 'other@example.com']),
      row(4, ['Third Customer', '9123456789', 'same@example.com']),
    ], mapping);
    expect(results.map(result => result.errors.map(error => error.code))).toEqual([[], ['duplicate_in_file'], ['duplicate_in_file']]);
  });

  it('requires name and mobile mappings and distinct source columns', () => {
    expect(() => importMappingSchema.parse({ mobile: 'Mobile' })).toThrow();
    expect(() => importMappingSchema.parse({ fullName: 'Mobile', mobile: 'Mobile' })).toThrow();
  });

  it('allows exact retries but rejects reused keys or checksum with conflicting identity', () => {
    expect(resolveCallingImportRetry({ idempotencyKey: 'same-key-123' }, false, 'same-key-123')).toBe('retry');
    expect(resolveCallingImportRetry(null, false, 'new-key-123')).toBe('new');
    expect(() => resolveCallingImportRetry({ idempotencyKey: 'first-key-123' }, false, 'other-key-123')).toThrow(AppError);
    expect(() => resolveCallingImportRetry(null, true, 'used-key-123')).toThrow(AppError);
  });
});
