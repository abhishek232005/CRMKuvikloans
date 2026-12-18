import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { CALLING_PERMISSION } from '../constants/calling-permissions';

const service = vi.hoisted(() => ({ startCallingAttempt: vi.fn(), saveCallingAttemptResult: vi.fn(), getCallingAttemptHistory: vi.fn(), listCallingCallbacks: vi.fn() }));
vi.mock('../services/calling-call.service', () => service);

import * as controller from '../controllers/calling-call.controller';
import { requireCallingPermission } from '../middleware/calling-auth.middleware';

const id = '11111111-1111-4111-8111-111111111111';
const employee = { id, email: 'employee@example.test', roles: ['sales_executive'], permissions: [CALLING_PERMISSION.ATTEMPTS_CREATE, CALLING_PERMISSION.HISTORY_VIEW, CALLING_PERMISSION.CALLBACKS_MANAGE] };
function context(body: unknown = {}, params: Record<string, string> = {}) {
  const req = { body, params, query: {}, auth: employee } as unknown as Request;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;
  return { req, res, next: vi.fn() };
}

describe('Calling attempts, outcomes and callback APIs', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts an idempotent mobile-call attempt with a valid submission key', async () => {
    service.startCallingAttempt.mockResolvedValue({ id, customer: { mobile: '+15550000000' } });
    const ctx = context({ submissionKey: '0123456789abcdef' }, { assignmentId: id });
    await controller.start(ctx.req, ctx.res, ctx.next);
    expect(service.startCallingAttempt).toHaveBeenCalledWith(employee, { assignmentId: id, submissionKey: '0123456789abcdef' });
    expect(ctx.res.status).toHaveBeenCalledWith(201);
    expect(ctx.next).not.toHaveBeenCalled();
  });

  it('rejects malformed start and result payloads before calling services', async () => {
    const start = context({ submissionKey: 'short' }, { assignmentId: 'bad' });
    await controller.start(start.req, start.res, start.next);
    expect(start.next).toHaveBeenCalled();
    const result = context({ connectionResult: 'invented', interestStatus: 'NONE', remarks: 'x'.repeat(2001) }, { attemptId: id });
    await controller.result(result.req, result.res, result.next);
    expect(result.next).toHaveBeenCalled();
    expect(service.startCallingAttempt).not.toHaveBeenCalled();
    expect(service.saveCallingAttemptResult).not.toHaveBeenCalled();
  });

  it('submits a typed outcome and callback time to the service', async () => {
    const body = { connectionResult: 'CONNECTED', interestStatus: 'CALLBACK_REQUIRED', callbackAt: '2030-01-01T10:00:00Z', remarks: 'Asked to call later' };
    service.saveCallingAttemptResult.mockResolvedValue({ id });
    const ctx = context(body, { attemptId: id });
    await controller.result(ctx.req, ctx.res, ctx.next);
    expect(service.saveCallingAttemptResult).toHaveBeenCalledWith(employee, id, { ...body, callbackAt: new Date(body.callbackAt) });
    expect(ctx.next).not.toHaveBeenCalled();
  });

  it.each([
    ['NOT_ATTENDED_CALL', 'NOT_ATTENDED_CALL'],
    ['PHONE_SWITCHED_OFF', 'PHONE_SWITCHED_OFF'],
  ])('accepts and saves the %s outcome', async (_label, interestStatus) => {
    const body = { connectionResult: 'NOT_CONNECTED', interestStatus };
    service.saveCallingAttemptResult.mockResolvedValue({ id, interestStatus });
    const ctx = context(body, { attemptId: id });
    await controller.result(ctx.req, ctx.res, ctx.next);
    expect(service.saveCallingAttemptResult).toHaveBeenCalledWith(employee, id, body);
    expect(ctx.res.json).toHaveBeenCalledWith({ success: true, data: { id, interestStatus } });
    expect(ctx.next).not.toHaveBeenCalled();
  });

  it('returns only service-scoped history and callbacks and checks route permissions', async () => {
    const history = context({}, { campaignCustomerId: id });
    service.getCallingAttemptHistory.mockResolvedValue([]);
    await controller.history(history.req, history.res, history.next);
    expect(service.getCallingAttemptHistory).toHaveBeenCalledWith(employee, id);
    const callbacks = context();
    service.listCallingCallbacks.mockResolvedValue([]);
    await controller.callbacks(callbacks.req, callbacks.res, callbacks.next);
    expect(service.listCallingCallbacks).toHaveBeenCalledWith(employee, 'all');
    const denied = { ...callbacks, req: { ...callbacks.req, auth: { ...employee, permissions: [] } } as unknown as Request };
    requireCallingPermission(CALLING_PERMISSION.ATTEMPTS_CREATE)(denied.req, denied.res, denied.next);
    expect(denied.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
