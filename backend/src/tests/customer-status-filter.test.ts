import { describe, expect, it } from 'vitest';
import { FULLY_DISBURSEMENT_FILTER, resolveCustomerStatusFilter } from '../utils/customer-status-filter';

describe('customer status filter mapping', () => {
  it('maps Disbursement to the stored Fully Disbursement current status', () => {
    expect(resolveCustomerStatusFilter(FULLY_DISBURSEMENT_FILTER)).toEqual({
      field: 'customer.current_status',
      value: 'Fully Disbursement',
    });
  });

  it('keeps ordinary lifecycle status filters on lifecycle_status', () => {
    expect(resolveCustomerStatusFilter('ACTIVE')).toEqual({ field: 'customer.lifecycle_status', value: 'ACTIVE' });
    expect(resolveCustomerStatusFilter()).toBeUndefined();
  });
});
