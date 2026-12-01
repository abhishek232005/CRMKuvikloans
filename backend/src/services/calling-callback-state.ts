export type CallingCallbackStatus = 'upcoming' | 'overdue' | 'completed';
export type CallingCallbackFilter = CallingCallbackStatus | 'all';

export function classifyCallingCallback(callbackAt: Date | string, completedAt: Date | string | null, now = new Date()): CallingCallbackStatus {
  if (completedAt) return 'completed';
  return new Date(callbackAt).getTime() > now.getTime() ? 'upcoming' : 'overdue';
}
