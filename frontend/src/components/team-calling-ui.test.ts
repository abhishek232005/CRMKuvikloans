import { describe, expect, it } from 'vitest';
import { canViewTeamCallingPerformance } from './team-calling-ui';

describe('Team Calling Performance dashboard visibility', () => {
  it('allows both organization admins to see analytics through the same Calling permission set', () => {
    expect(canViewTeamCallingPerformance(['super_admin'], true)).toBe(true);
    expect(canViewTeamCallingPerformance(['master_admin'], true)).toBe(true);
  });

  it('requires report permission for ASM', () => {
    for (const role of ['area_sales_manager']) {
      expect(canViewTeamCallingPerformance([role], false)).toBe(false);
      expect(canViewTeamCallingPerformance([role], true)).toBe(true);
    }
  });

  it('does not show performance to employees or unrelated administrator-like roles', () => {
    expect(canViewTeamCallingPerformance(['sales_executive'], true)).toBe(false);
    expect(canViewTeamCallingPerformance(['system_super_admin'], true)).toBe(false);
    expect(canViewTeamCallingPerformance(['admin'], true)).toBe(false);
  });
});
