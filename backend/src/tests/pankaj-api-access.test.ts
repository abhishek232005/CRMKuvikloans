import { describe, expect, it, vi } from 'vitest';
import { restrictPankajApi } from '../middleware/pankaj-access.middleware';

function invoke(path: string, email = 'pankaj.kumawat@kuvikloans.com') {
  const req = { path, auth: { email } } as never;
  const next = vi.fn();
  restrictPankajApi(req, {} as never, next);
  return next;
}

describe('Pankaj API page access', () => {
  it.each(['/applications', '/eligibility/check', '/dashboard/overview', '/users', '/roles', '/notifications', '/customers/record-id/loans', '/customers/record-id/audit-history'])(
    'denies %s', path => expect((invoke(path).mock.calls[0][0] as { statusCode?: number }).statusCode).toBe(403),
  );

  it.each(['/customers', '/customers/record-id', '/leads', '/leads/record-id', '/reference-data', '/customer-reference-data', '/dashboard/performance/me', '/dashboard/performance/amount'])(
    'allows CRM route %s through the page gate', path => expect(invoke(path)).toHaveBeenCalledWith(),
  );

  it('does not apply the individual restriction to another account', () => {
    expect(invoke('/applications', 'someone.else@example.com')).toHaveBeenCalledWith();
  });
});
