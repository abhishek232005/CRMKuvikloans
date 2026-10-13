import { describe, expect, it } from 'vitest';
import { customerStatusQueryParams, FULLY_DISBURSEMENT_FILTER } from './customer-status-filter';

describe('customer status filter query', () => {
  it('requests only customers whose current status is Fully Disbursement', () => {
    expect(customerStatusQueryParams(FULLY_DISBURSEMENT_FILTER)).toEqual({
      lifecycleStatus: undefined,
      currentStatus: 'Fully Disbursement',
    });
  });

  it('preserves existing lifecycle filtering for other statuses', () => {
    expect(customerStatusQueryParams('ACTIVE')).toEqual({ lifecycleStatus: 'ACTIVE', currentStatus: undefined });
  });
});
