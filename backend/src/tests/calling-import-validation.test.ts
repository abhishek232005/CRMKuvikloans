import { describe, expect, it } from 'vitest';
import { AppError } from '../middleware/error-handler';
import { resolveCallingImportRetry, validateMappedCallingRows, normalizeIndianMobile, importMappingSchema, summarizeCallingImportRows } from '../services/calling-import-validation';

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

  it('accepts partial mappings so missing required fields are reported on each row', () => {
    expect(importMappingSchema.parse({ mobile: 'Mobile' })).toEqual({ mobile: 'Mobile' });
    const missingMapping = validateMappedCallingRows([row(2, ['A Person', '9876543210', ''])], { mobile: 'Mobile' });
    expect(missingMapping[0].errors).toContainEqual({ field: 'fullName', code: 'required' });
    const noMapping = validateMappedCallingRows([row(3, ['A Person', '9876543210', ''])], {});
    expect(noMapping[0].errors.map(error => [error.field, error.code])).toEqual([['fullName', 'required'], ['mobile', 'required']]);
  });

  it('maps case and punctuation variations to the source headers and rejects ambiguous matches', () => {
    const rows = [{ row: { rowNumber: 2 }, raw: { headers: [' CUSTOMER   NAME ', 'Mobile-Number'], values: ['A Person', '9876543210'] } }];
    const mapped = validateMappedCallingRows(rows, { fullName: 'customer name', mobile: 'MOBILE number' });
    expect(mapped[0].mapped).toEqual({ fullName: 'A Person', mobile: '9876543210' });
    expect(mapped[0].errors).toEqual([]);

    const ambiguous = validateMappedCallingRows([{ row: { rowNumber: 2 }, raw: { headers: ['Mobile Number', 'Mobile-Number'], values: ['9876543210', '9876543211'] } }], { fullName: 'Name', mobile: 'MobileNumber' });
    expect(ambiguous[0].errors).toContainEqual({ field: 'mobile', code: 'mapped_column_ambiguous' });
  });

  it('rejects mapping two fields to the same normalized source column', () => {
    expect(() => importMappingSchema.parse({ fullName: 'Customer Name', mobile: 'customer-name' })).toThrow();
  });

  it('treats blank optional mapping values as unmapped fields', () => {
    expect(importMappingSchema.parse({ fullName: 'Name', mobile: 'Mobile', state: '', employmentType: '   ' }))
      .toEqual({ fullName: 'Name', mobile: 'Mobile' });
  });

  it('keeps preview counters consistent with each row status', () => {
    expect(summarizeCallingImportRows([
      { status: 'VALID' }, { status: 'MATCHED' }, { status: 'INVALID' },
      { status: 'DUPLICATE' }, { status: 'SKIPPED' }, { status: 'FAILED' },
    ])).toEqual({ totalRows: 6, validRows: 2, invalidRows: 1, matchedRows: 1, newRows: 1, duplicateRows: 1, skippedRows: 1, failedRows: 1 });
  });

  it('reopens a matching checksum after file reselection but rejects a key reused for different content', () => {
    expect(resolveCallingImportRetry({ id: 'batch-a' }, { id: 'batch-a' })).toBe('retry');
    expect(resolveCallingImportRetry({ id: 'batch-a' }, null)).toBe('retry');
    expect(resolveCallingImportRetry(null, null)).toBe('new');
    expect(() => resolveCallingImportRetry({ id: 'batch-a' }, { id: 'batch-b' })).toThrow(AppError);
    expect(() => resolveCallingImportRetry(null, { id: 'batch-b' })).toThrow(AppError);
  });
});
