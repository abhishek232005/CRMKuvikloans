import { describe, expect, it } from 'vitest';
import { areAllCallingCustomersSelected, hasValidReassignmentReason, selectableCallingCustomerIds, updateCallingCustomerSelection } from './calling-assignment-selection';

describe('Calling assignment selection', () => {
  const rows = [
    { campaignCustomerId: 'unassigned-a', workflowStatus: 'PENDING', activeAssignment: null },
    { campaignCustomerId: 'unassigned-b', workflowStatus: 'PENDING', activeAssignment: null },
    { campaignCustomerId: 'already-assigned', workflowStatus: 'PENDING', activeAssignment: { id: 'assignment' } },
    { campaignCustomerId: 'completed', workflowStatus: 'COMPLETED', activeAssignment: null },
  ];

  it('only enables selection for pending unassigned customers', () => {
    expect(selectableCallingCustomerIds(rows)).toEqual(['unassigned-a', 'unassigned-b']);
    expect(selectableCallingCustomerIds(rows.slice(2))).toEqual([]);
    expect(areAllCallingCustomersSelected([], [])).toBe(false);
  });

  it('selects and clears all eligible visible rows without losing off-filter selections', () => {
    expect(updateCallingCustomerSelection(['off-filter'], ['unassigned-a', 'unassigned-b'], true)).toEqual(['off-filter', 'unassigned-a', 'unassigned-b']);
    expect(updateCallingCustomerSelection(['off-filter', 'unassigned-a', 'unassigned-b'], ['unassigned-a', 'unassigned-b'], false)).toEqual(['off-filter']);
    expect(areAllCallingCustomersSelected(['unassigned-a', 'unassigned-b'], ['off-filter', 'unassigned-a', 'unassigned-b'])).toBe(true);
  });

  it('requires a non-blank reassignment reason', () => {
    expect(hasValidReassignmentReason('  ')).toBe(false);
    expect(hasValidReassignmentReason('x')).toBe(false);
    expect(hasValidReassignmentReason(' Team change ')).toBe(true);
  });
});
