import 'reflect-metadata';
import type { Request, Response, NextFunction } from 'express';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../services/auth.service', () => ({ getAuthUser: vi.fn() }));
import { requirePermission } from '../middleware/auth.middleware';
import { AppError } from '../middleware/error-handler';

describe('eligibility page permission', () => {
  it('does not treat Leads update access as Eligibility access', () => {
    const next = vi.fn();
    requirePermission('eligibility.view')(
      { auth: { id: 'disha', email: 'disha@example.com', roles: ['channel_and_operation_manager'], permissions: ['customers.view', 'leads.view', 'leads.update'] } } as Request,
      {} as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0]).toBeInstanceOf(AppError);
    expect((next.mock.calls[0][0] as AppError).statusCode).toBe(403);
  });

  it('allows an account only when Eligibility access is explicitly granted', () => {
    const next = vi.fn();
    requirePermission('eligibility.view')(
      { auth: { id: 'credit-user', email: 'credit@example.com', roles: ['credit_operations'], permissions: ['eligibility.view'] } } as Request,
      {} as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });
});
