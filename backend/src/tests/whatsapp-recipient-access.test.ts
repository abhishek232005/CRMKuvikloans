import { describe, expect, it, vi } from 'vitest';
vi.mock('../services/auth.service', () => ({ getAuthUser: vi.fn() }));
import { requireSuperAdmin } from '../middleware/auth.middleware';

function runGuard(roles: string[]) {
  const next = vi.fn();
  requireSuperAdmin({ auth: { id: 'user-id', roles, permissions: [] } } as never, {} as never, next);
  return next;
}

describe('WhatsApp recipient administration access', () => {
  it.each(['super_admin', 'master_admin'])('allows %s', role => {
    const next = runGuard([role]);
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects employees', () => {
    const next = runGuard(['sales_executive']);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });
});
