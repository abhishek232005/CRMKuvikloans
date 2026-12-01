import { z } from 'zod';
import { AppError } from '../middleware/error-handler';

export const importFields = ['fullName', 'mobile', 'alternateMobile', 'email', 'city', 'state', 'loanType', 'requiredLoanAmount', 'employmentType', 'monthlyIncome', 'remarks'] as const;
export type ImportField = typeof importFields[number];
export type ImportError = { field: ImportField | 'row'; code: string };
export type CanonicalRow = Partial<Record<ImportField, string>>;
export type RawImportRow = { headers: string[]; values: unknown[] };
export const importMappingSchema = z.record(z.string(), z.string().min(1).max(160)).superRefine((mapping, ctx) => {
  for (const required of ['fullName', 'mobile']) if (!mapping[required]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [required], message: `${required} mapping is required` });
  for (const key of Object.keys(mapping)) if (!importFields.includes(key as ImportField)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Unsupported import field' });
  if (new Set(Object.values(mapping)).size !== Object.values(mapping).length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [], message: 'Each source column can only be mapped once' });
});
const text = (value: unknown) => value === null || value === undefined ? '' : String(value).trim();
export const normalizeIndianMobile = (value: unknown): string | null => {
  let digits = text(value).replace(/\D/g, '');
  if (digits.startsWith('0091') && digits.length === 14) digits = digits.slice(4);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
};
export const normalizeEmail = (value: string) => value.trim().toLowerCase();

export function resolveCallingImportRetry(checksumMatch: { idempotencyKey: string } | null, keyAlreadyUsed: boolean, requestedKey: string): 'new' | 'retry' {
  if (checksumMatch) {
    if (checksumMatch.idempotencyKey !== requestedKey) throw new AppError(409, 'This file was already uploaded to this campaign');
    return 'retry';
  }
  if (keyAlreadyUsed) throw new AppError(409, 'This idempotency key was already used for a different file');
  return 'new';
}

export function validateMappedCallingRows<T extends { rowNumber: number }>(rawRows: Array<{ row: T; raw: RawImportRow }>, mapping: Record<string, string>) {
  const processed = rawRows.map(({ row, raw }) => {
    const errors: ImportError[] = [];
    if (Object.values(mapping).some(header => !raw.headers.includes(header))) {
      errors.push({ field: 'row', code: 'mapped_column_not_found' });
      return { row, mapped: {} as CanonicalRow, errors, mobile: null as string | null, email: null as string | null };
    }
    const mapped: CanonicalRow = {};
    for (const [field, header] of Object.entries(mapping) as Array<[ImportField, string]>) {
      const value = text(raw.values[raw.headers.indexOf(header)]);
      if (value) mapped[field] = value;
    }
    if (!mapped.fullName || mapped.fullName.length < 2) errors.push({ field: 'fullName', code: 'required_or_invalid' });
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
