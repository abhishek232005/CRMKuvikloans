export const callingOutcomeOptions = [
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'NOT_INTERESTED', label: 'Not interested' },
  { value: 'CALLBACK_REQUIRED', label: 'Callback required' },
  { value: 'NOT_QUALIFIED', label: 'Not qualified' },
  { value: 'DOCUMENTS_PENDING', label: 'Documents pending' },
  { value: 'QUALIFIED', label: 'Qualified' },
  { value: 'NOT_ATTENDED_CALL', label: 'Not attended call' },
  { value: 'PHONE_SWITCHED_OFF', label: 'Phone switched off' },
] as const;

const outcomeLabels = new Map<string, string>(callingOutcomeOptions.map(({ value, label }) => [value, label]));

export function callingOutcomeLabel(value: string | null | undefined, fallback = '—') {
  return value ? outcomeLabels.get(value) ?? value : fallback;
}
