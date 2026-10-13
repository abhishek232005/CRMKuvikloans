export const FULLY_DISBURSEMENT_FILTER = 'FULLY_DISBURSEMENT';

export function resolveCustomerStatusFilter(status?: string, currentStatus?: string) {
  if (currentStatus) return { field: 'customer.current_status' as const, value: currentStatus };
  if (status === FULLY_DISBURSEMENT_FILTER) {
    return { field: 'customer.current_status' as const, value: 'Fully Disbursement' };
  }
  return status ? { field: 'customer.lifecycle_status' as const, value: status } : undefined;
}
