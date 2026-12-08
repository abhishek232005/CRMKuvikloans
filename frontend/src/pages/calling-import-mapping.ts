export const callingImportFields = ['fullName', 'mobile', 'alternateMobile', 'email', 'city', 'state', 'loanType', 'requiredLoanAmount', 'employmentType', 'monthlyIncome', 'remarks'] as const;
export type CallingImportField = typeof callingImportFields[number];

const normalizeHeader = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases: Record<CallingImportField, string[]> = {
  fullName: ['fullname', 'name', 'customer', 'customername', 'customerfullname', 'clientname', 'borrowername', 'applicantname'],
  mobile: ['mobile', 'mobileno', 'mobilenumber', 'primarymobile', 'primarymobilenumber', 'phone', 'phoneno', 'phonenumber', 'contactnumber', 'telephone', 'cellphone'],
  alternateMobile: ['alternatemobile', 'alternatemobileno', 'alternatemobilenumber', 'alternatephone', 'secondarymobile', 'secondaryphone'],
  email: ['email', 'emailaddress', 'customeremail'],
  city: ['city', 'town'],
  state: ['state', 'province'],
  loanType: ['loantype', 'loanproduct', 'product', 'producttype'],
  requiredLoanAmount: ['requiredloanamount', 'loanamount', 'requestedloanamount', 'amount'],
  employmentType: ['employmenttype', 'employment', 'occupation', 'profession'],
  monthlyIncome: ['monthlyincome', 'income', 'monthlysalary'],
  remarks: ['remarks', 'notes', 'comment', 'comments'],
};

export function sanitizeCallingImportMapping(mapping: Record<string, unknown> | null | undefined): Record<string, string> {
  if (!mapping) return {};
  const clean: Record<string, string> = {};
  const used = new Set<string>();
  for (const field of callingImportFields) {
    const source = mapping[field];
    if (typeof source !== 'string' || !source.trim()) continue;
    const normalized = normalizeHeader(source);
    if (!normalized || used.has(normalized)) continue;
    used.add(normalized);
    clean[field] = source;
  }
  return clean;
}

export function isCallingSourceMappedElsewhere(field: string, source: string, mapping: Record<string, string>): boolean {
  const normalized = normalizeHeader(source);
  if (!normalized) return false;
  return Object.entries(mapping).some(([mappedField, mappedSource]) => mappedField !== field && normalizeHeader(mappedSource) === normalized);
}

export function updateCallingImportMapping(mapping: Record<string, string>, field: string, source: string): Record<string, string> {
  if (isCallingSourceMappedElsewhere(field, source, mapping)) return sanitizeCallingImportMapping(mapping);
  const next = { ...mapping };
  if (source.trim()) next[field] = source;
  else delete next[field];
  return sanitizeCallingImportMapping(next);
}

export function suggestCallingImportMapping(headers: string[]): Record<string, string> {
  const normalized = headers.map(header => normalizeHeader(header));
  const mapping: Record<string, string> = {};
  for (const field of callingImportFields) {
    const accepted = new Set(aliases[field]);
    const index = normalized.findIndex(header => accepted.has(header));
    if (index >= 0) mapping[field] = headers[index];
  }
  return sanitizeCallingImportMapping(mapping);
}
