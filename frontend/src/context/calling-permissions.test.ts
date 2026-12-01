import { describe, expect, it } from 'vitest';
import { canUserCall } from './calling-permissions';

describe('organization Calling permissions', () => {
  it('treats master_admin and super_admin identically across Calling read and write permissions', () => {
    const permissions = ['calling.campaigns.manage', 'calling.import', 'calling.assign', 'calling.attempts.create', 'calling.reports.export'];
    for (const role of ['master_admin', 'super_admin']) {
      for (const permission of permissions) expect(canUserCall([role], [], permission)).toBe(true);
    }
  });

  it('does not elevate a generic admin role or widen non-Calling permissions', () => {
    expect(canUserCall(['admin'], [], 'calling.import')).toBe(false);
    expect(canUserCall(['super_admin'], [], 'customers.delete')).toBe(false);
  });
});
