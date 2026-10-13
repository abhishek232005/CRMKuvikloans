const protectedRoleCodes = new Set([
  'super_admin', 'master_admin', 'business_head', 'sales_manager',
  'sales_executive', 'credit_operations', 'legal_technical', 'accounts', 'channel_partner',
]);

export function formatRoleCode(value: string, existingCode?: string): string {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, '_');
  if (existingCode && protectedRoleCodes.has(existingCode) && normalized === existingCode) return existingCode;
  return normalized.replace(/[a-z]/, character => character.toUpperCase());
}
