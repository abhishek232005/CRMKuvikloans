import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
vi.mock('../services/auth.service', () => ({ getAuthUser: vi.fn() }));
import { requireSuperAdmin } from '../middleware/auth.middleware';

function run(roles: string[]) {
  const req = { auth: { roles } } as unknown as Request;
  const res = {} as Response;
  const next = vi.fn();
  requireSuperAdmin(req, res, next);
  return next;
}

describe('CRM Excel export access', () => {
  it.each(['super_admin', 'master_admin'])('allows %s', role => {
    expect(run([role])).toHaveBeenCalledWith();
  });
  it.each(['sales_executive', 'sales_manager', 'business_head', 'credit_operations'])('returns 403 for %s', role => {
    expect(run([role])).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
