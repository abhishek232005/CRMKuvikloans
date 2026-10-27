import { describe, expect, it } from 'vitest';
import { isRevokedLeadAccessError, revokedLeadAccessMessage } from './lead-access-error';

describe('revoked Lead access error', () => {
  it('recognizes only the backend revoked-share 403 response', () => {
    expect(isRevokedLeadAccessError({ response: { status: 403, data: { errors: { code: 'LEAD_SHARING_REVOKED' } } } })).toBe(true);
    expect(isRevokedLeadAccessError({ response: { status: 403, data: { errors: { code: 'FORBIDDEN' } } } })).toBe(false);
    expect(isRevokedLeadAccessError({ response: { status: 404, data: { errors: { code: 'LEAD_SHARING_REVOKED' } } } })).toBe(false);
  });

  it('shows the requested user-facing copy', () => {
    expect(revokedLeadAccessMessage).toBe('Access Denied: You no longer have access to this Lead because the Lead owner has revoked sharing permission. Please contact the Lead owner or your administrator if you need access.');
  });
});
