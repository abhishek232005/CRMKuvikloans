import { describe, expect, it } from 'vitest';
import { formatRoleCode } from './role-code';

describe('role code formatting on save', () => {
  it.each([
    ['director', 'Director'],
    ['sales manager', 'Sales_manager'],
    ['SALES_MANAGER', 'Sales_manager'],
  ])('formats a newly entered code for create and edit', (input, expected) => {
    expect(formatRoleCode(input)).toBe(expected);
  });

  it('preserves reserved role identifiers when an existing role is edited unchanged', () => {
    expect(formatRoleCode('super_admin', 'super_admin')).toBe('super_admin');
    expect(formatRoleCode('sales_executive', 'sales_executive')).toBe('sales_executive');
  });
});
