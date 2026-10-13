import { describe, expect, it, vi } from 'vitest';
import { requireNotificationAdmin } from '../middleware/notification-access.middleware';

function checkAccess(auth?: { id: string; roles: string[]; permissions: string[] }) {
  const next = vi.fn();
  requireNotificationAdmin({ auth } as never, {} as never, next);
  return next;
}

describe('notification access', () => {
  it.each(['super_admin', 'master_admin'])('allows %s', role => {
    const next = checkAccess({ id: 'admin-id', roles: [role], permissions: [] });
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects an authenticated employee with 403', () => {
    const next = checkAccess({ id: 'employee-id', roles: ['sales_executive'], permissions: ['notifications.view'] });
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it('rejects an unauthenticated request with 401', () => {
    const next = checkAccess(undefined);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
  });
});
