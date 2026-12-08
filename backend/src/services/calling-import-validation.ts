import { z } from 'zod';
import { AppError } from '../middleware/error-handler';

export const importFields = ['fullName', 'mobile', 'alternateMobile', 'email', 'city', 'state', 'loanType', 'requiredLoanAmount', 'employmentType', 'monthlyIncome', 'remarks'] as const;
export type ImportField = typeof importFields[number];
export type ImportError = { field: ImportField | 'row'; code: string };
export type CanonicalRow = Partial<Record<ImportField, string>>;
export type RawImportRow = { headers: string[]; values: unknown[] };
export const importMappingSchema = z.record(z.string(), z.string().max(160))
  .transform(mapping => Object.fromEntries(Object.entries(mapping).filter(([, source]) => source.trim().length > 0)))
  .superRefine((mapping, ctx) => {
  for (const key of Object.keys(mapping)) if (!importFields.includes(key as ImportField)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Unsupported import field' });
  const normalizedSources = Object.values(mapping).map(normalizeImportHeader);
  if (new Set(normalizedSources).size !== normalizedSources.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [], message: 'Each source column can only be mapped once' });
});
const text = (value: unknown) => value === null || value === undefined ? '' : String(value).trim();
const normalizeImportHeader = (value: string) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
export const normalizeIndianMobile = (value: unknown): string | null => {
  let digits = text(value).replace(/\D/g, '');
  if (digits.startsWith('0091') && digits.length === 14) digits = digits.slice(4);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
};
export const normalizeEmail = (value: string) => value.trim().toLowerCase();

export function summarizeCallingImportRows(rows: Array<{ status: string }>) {
  const count = (status: string) => rows.filter(row => row.status === status).length;
  const validRows = count('VALID') + count('MATCHED');
  const matchedRows = count('MATCHED');
  return {
    totalRows: rows.length,
    validRows,
    invalidRows: count('INVALID'),
    matchedRows,
    newRows: Math.max(0, validRows - matchedRows),
    duplicateRows: count('DUPLICATE'),
    skippedRows: count('SKIPPED'),
    failedRows: count('FAILED'),
  };
}

export function resolveCallingImportRetry(checksumMatch: { id: string } | null, keyMatch: { id: string } | null): 'new' | 'retry' {
  // A matching checksum is the strongest idempotency signal: opening the same
  // file again must return its existing batch even if the browser generated a
  // fresh key after the user reselected the file.
  if (checksumMatch) {
    if (keyMatch && keyMatch.id !== checksumMatch.id) throw new AppError(409, 'This idempotency key was already used for a different file');
    return 'retry';
  }
  if (keyMatch) throw new AppError(409, 'This idempotency key was already used for a different file');
  return 'new';
}

export function validateMappedCallingRows<T extends { rowNumber: number }>(rawRows: Array<{ row: T; raw: RawImportRow }>, mapping: Record<string, string>) {
  const processed = rawRows.map(({ row, raw }) => {
    const errors: ImportError[] = [];
    const mapped: CanonicalRow = {};
    for (const [field, header] of Object.entries(mapping) as Array<[ImportField, string]>) {
      const exactIndex = raw.headers.indexOf(header);
      const normalizedMatches = raw.headers.flatMap((candidate, index) => normalizeImportHeader(candidate) === normalizeImportHeader(header) ? [index] : []);
      const sourceIndex = exactIndex >= 0 ? exactIndex : normalizedMatches.length === 1 ? normalizedMatches[0] : -1;
      if (sourceIndex < 0) {
        errors.push({ field, code: normalizedMatches.length > 1 ? 'mapped_column_ambiguous' : 'mapped_column_not_found' });
        continue;
      }
      const value = text(raw.values[sourceIndex]);
      if (value) mapped[field] = value;
    }
    if (!mapped.fullName) errors.push({ field: 'fullName', code: 'required' });
    else if (mapped.fullName.length < 2) errors.push({ field: 'fullName', code: 'invalid_name' });
    const mobile = normalizeIndianMobile(mapped.mobile);
    if (!mapped.mobile) errors.push({ field: 'mobile', code: 'required' });
    else if (!mobile) errors.push({ field: 'mobile', code: 'invalid_indian_mobile' });
    if (mapped.email && !z.string().email().safeParse(mapped.email).success) errors.push({ field: 'email', code: 'invalid_email' });
    for (const field of ['requiredLoanAmount', 'monthlyIncome'] as const) if (mapped[field] && (!/^\d+(\.\d{1,2})?$/.test(mapped[field]!) || Number(mapped[field]) < 0)) errors.push({ field, code: 'invalid_amount' });
    return { row, mapped, errors, mobile, email: mapped.email ? normalizeEmail(mapped.email) : null };
  });
  const seen = new Set<string>();
  for (const item of processed) {
    if (item.errors.length) continue;
    const identities = [item.mobile ? `m:${item.mobile}` : '', item.email ? `e:${item.email}` : ''].filter(Boolean);
    if (identities.some(identity => seen.has(identity))) item.errors.push({ field: 'row', code: 'duplicate_in_file' });
    else identities.forEach(identity => seen.add(identity));
  }
  return processed;
}
