import { followUpStatuses } from './customer-form';

export const FULLY_DISBURSEMENT_FILTER = 'FULLY_DISBURSEMENT';
export const CURRENT_STATUS_FILTER_PREFIX = 'CURRENT_STATUS:';
export const currentStatusOptions = [...new Set(Object.values(followUpStatuses).flat())];

export const currentStatusFilterValue = (value: string) => `${CURRENT_STATUS_FILTER_PREFIX}${value}`;
export function currentStatusFromFilter(value: string): string | undefined {
  if (value === FULLY_DISBURSEMENT_FILTER) return 'Fully Disbursement';
  return value.startsWith(CURRENT_STATUS_FILTER_PREFIX) ? value.slice(CURRENT_STATUS_FILTER_PREFIX.length) : undefined;
}

export function customerStatusQueryParams(status: string) {
  const currentStatus = currentStatusFromFilter(status);
  return {
    lifecycleStatus: status && !currentStatus ? status : undefined,
    currentStatus,
  };
}

export function leadStatusQueryParams(status: string) {
  const currentStatus = currentStatusFromFilter(status);
  return { status: currentStatus ? undefined : status || undefined, currentStatus };
}
