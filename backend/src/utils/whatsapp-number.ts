export function normalizeWhatsAppNumber(value?: string | null): string | undefined {
  if (!value) return undefined;
  const digits = value.replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return undefined;
  return digits;
}

export function normalizeConfiguredWhatsAppRecipients(
  values: ReadonlyArray<{ phoneE164: string; isActive: boolean }>,
): string[] {
  return [...new Set(values.filter(item => item.isActive)
    .map(item => normalizeWhatsAppNumber(item.phoneE164))
    .filter((phone): phone is string => Boolean(phone)))];
}
