import { describe, expect, it } from 'vitest';
import { formatRoleCode, isReservedRoleCode } from '../utils/role-code';

describe('role code formatting for create and edit', () => {
  it.each([
    ['director', 'Director'],
    ['sales manager', 'Sales_manager'],
    ['SALES_MANAGER', 'Sales_manager'],
  ])('normalizes %s to %s only when submitted', (input, expected) => {
    expect(formatRoleCode(input)).toBe(expected);
  });

  it('keeps built-in RBAC codes stable when saved without changes', () => {
    expect(formatRoleCode('super_admin', 'super_admin')).toBe('super_admin');
    expect(formatRoleCode('sales_executive', 'sales_executive')).toBe('sales_executive');
  });

  it('identifies built-in role codes so an edit cannot rename an RBAC role', () => {
    expect(isReservedRoleCode('sales_manager')).toBe(true);
    expect(isReservedRoleCode('Director')).toBe(false);
  });
});
