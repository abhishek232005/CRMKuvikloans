import { describe, expect, it } from 'vitest';
import { canRevokeLeadShare } from './lead-sharing-permissions';

describe('Lead sharing revoke permission', () => {
  const ownerId = 'lead-owner';

  it('allows the original assigned owner only when existing share permission is present', () => {
    expect(canRevokeLeadShare(ownerId, ownerId, true)).toBe(true);
    expect(canRevokeLeadShare(ownerId, ownerId, false)).toBe(false);
  });

  it('hides revoke from a shared recipient, unrelated employee, and non-owner Admin', () => {
    expect(canRevokeLeadShare('shared-recipient', ownerId, true)).toBe(false);
    expect(canRevokeLeadShare('unrelated-employee', ownerId, true)).toBe(false);
    expect(canRevokeLeadShare('admin', ownerId, true)).toBe(false);
    expect(canRevokeLeadShare(undefined, ownerId, true)).toBe(false);
  });
});
