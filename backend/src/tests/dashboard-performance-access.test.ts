import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../services/auth.service', () => ({ getAuthUser: vi.fn() }));
import { requireAnyPermission } from '../middleware/auth.middleware';

const invoke = (permissions: string[]) => {
  const next = vi.fn();
  requireAnyPermission('customers.view', 'leads.view')(
    { auth: { permissions } } as never,
    {} as never,
    next,
  );
  return next;
};

describe('personal performance dashboard access', () => {
  it('allows an employee with customer visibility', () => {
    expect(invoke(['customers.view'])).toHaveBeenCalledWith();
  });

  it('allows an employee with lead visibility', () => {
    expect(invoke(['leads.view'])).toHaveBeenCalledWith();
  });

  it('does not allow a user with neither CRM visibility permission', () => {
    const next = invoke(['customers.create']);
    expect((next.mock.calls[0][0] as { statusCode?: number }).statusCode).toBe(403);
  });
});
