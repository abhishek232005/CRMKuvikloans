import { describe, expect, it } from 'vitest';
import { selectCallingRowsByRange } from './calling-row-range';

const rows = Array.from({ length: 1200 }, (_, index) => ({
  campaignCustomerId: `customer-${index + 1}`,
  workflowStatus: index === 8 ? 'COMPLETED' : 'PENDING',
  activeAssignment: index === 5 ? { id: 'existing-assignment' } : null,
  customer: { fullName: `Customer ${index + 1}` },
}));

describe('Calling assignment row ranges', () => {
  it('selects single rows and multiple ranges as one-based rows of the provided filtered list', () => {
    expect(selectCallingRowsByRange('5', rows, []).selectedIds).toEqual(['customer-5']);
    expect(selectCallingRowsByRange('1-3, 10-12', rows, []).selectedIds).toEqual([
      'customer-1', 'customer-2', 'customer-3', 'customer-10', 'customer-11', 'customer-12',
    ]);
    const eligibleRows = rows.map(row => ({ ...row, workflowStatus: 'PENDING', activeAssignment: null }));
    expect(selectCallingRowsByRange('1-50', eligibleRows, []).selectedIds).toHaveLength(50);
  });

  it('rejects malformed, descending, overlapping, duplicate, and out-of-range selections without changing selection', () => {
    for (const input of ['', '1,,2', '0', '5-2', '1-3, 3-4', '1201']) {
      const result = selectCallingRowsByRange(input, rows, ['preselected']);
      expect(result.ok, input).toBe(false);
      expect(result.selectedIds).toEqual(['preselected']);
      expect(result.error).toBeTruthy();
    }
    expect(selectCallingRowsByRange('1', rows, ['customer-1']).error).toContain('already selected');
  });

  it('rejects assigned and completed rows rather than silently skipping them', () => {
    const result = selectCallingRowsByRange('6, 9', rows, []);
    expect(result.ok).toBe(false);
    expect(result.selectedIds).toEqual([]);
    expect(result.error).toContain('6 (Customer 6)');
    expect(result.error).toContain('9 (Customer 9)');
  });

  it('allows ranges larger than one API transaction without imposing a total selection cap', () => {
    const eligibleRows = rows.map(row => ({ ...row, workflowStatus: 'PENDING', activeAssignment: null }));
    expect(selectCallingRowsByRange('1-1000', eligibleRows, []).selectedIds).toHaveLength(1000);
    expect(selectCallingRowsByRange('1-1200', eligibleRows, []).selectedIds).toHaveLength(1200);
    expect(selectCallingRowsByRange('1-1201', eligibleRows, []).ok).toBe(false);
  });

  it.each([1000, 5000, 10000, 20001])('selects %i rows without a total batch ceiling', total => {
    const largeRows = Array.from({ length: total }, (_, index) => ({ campaignCustomerId: `large-${index + 1}`, workflowStatus: 'PENDING', activeAssignment: null }));
    const selection = selectCallingRowsByRange(`1-${total}`, largeRows, []);
    expect(selection.ok).toBe(true);
    expect(selection.selectedIds).toHaveLength(total);
    expect(selection.selectedIds[0]).toBe('large-1');
    expect(selection.selectedIds.at(-1)).toBe(`large-${total}`);
  });

  it('rejects huge out-of-range values before iterating them', () => {
    expect(selectCallingRowsByRange('1-999999999999', rows, []).error).toContain('outside the current filtered list');
  });
});
