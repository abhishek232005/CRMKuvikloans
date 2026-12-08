import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../services/auth.service', () => ({ getAuthUser: vi.fn() }));
import { requireSuperAdmin } from '../middleware/auth.middleware';

function invoke(roles: string[]) {
  const next = vi.fn();
  requireSuperAdmin({ auth: { roles } } as never, {} as never, next);
  return next;
}

describe('amount performance administration access', () => {
  it.each(['super_admin', 'master_admin'])('allows %s to configure stored amount targets', role => {
    expect(invoke([role])).toHaveBeenCalledWith();
  });

  it.each(['manager', 'sales_executive'])('rejects %s target modification', role => {
    const next = invoke([role]);
    expect((next.mock.calls[0][0] as { statusCode?: number }).statusCode).toBe(403);
  });
});
