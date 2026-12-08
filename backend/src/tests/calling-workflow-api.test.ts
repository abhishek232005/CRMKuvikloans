import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AppError } from '../middleware/error-handler';
import { CALLING_PERMISSION } from '../constants/calling-permissions';

const service = vi.hoisted(() => ({
  assignCallingCustomers: vi.fn(), reassignCallingCustomer: vi.fn(), listMyCallingQueue: vi.fn(),
  getMyCallingProgress: vi.fn(), setMyCallingProgress: vi.fn(), listCampaignCallingCustomers: vi.fn(),
}));
vi.mock('../services/calling-workflow.service', () => service);

import * as controller from '../controllers/calling-workflow.controller';
import { requireCallingPermission } from '../middleware/calling-auth.middleware';

const id = '11111111-1111-4111-8111-111111111111';
const secondId = '22222222-2222-4222-8222-222222222222';
const master = { id, email: 'master@example.test', roles: ['master_admin'], permissions: [CALLING_PERMISSION.ASSIGN, CALLING_PERMISSION.REASSIGN] };
const employee = { id, email: 'employee@example.test', roles: ['sales_executive'], permissions: [CALLING_PERMISSION.QUEUE_VIEW, CALLING_PERMISSION.PROGRESS_MANAGE] };

function context(body: unknown = {}, params: Record<string, string> = {}, auth: { id: string; email: string; roles: string[]; permissions: string[] } = master) {
  const req = { body, params, auth } as unknown as Request;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;
  return { req, res, next: vi.fn() };
}

describe('Calling assignment and employee workflow APIs', () => {
  beforeEach(() => vi.clearAllMocks());

  it('validates and forwards bulk assignment requests', async () => {
    service.assignCallingCustomers.mockResolvedValue([{ id: secondId }]);
    const ctx = context({ campaignCustomerIds: [secondId], employeeId: id, reason: 'New team allocation' }, { id: id });
    await controller.assign(ctx.req, ctx.res, ctx.next);
    expect(service.assignCallingCustomers).toHaveBeenCalledWith(master, { campaignId: id, campaignCustomerIds: [secondId], employeeId: id, reason: 'New team allocation' });
    expect(ctx.res.status).toHaveBeenCalledWith(201);
    expect(ctx.next).not.toHaveBeenCalled();
  });

  it('accepts one bounded transaction chunk and rejects requests larger than that operational chunk', async () => {
    const bulkIds = Array.from({ length: 250 }, (_, index) => `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`);
    service.assignCallingCustomers.mockResolvedValueOnce([]);
    const bulk = context({ campaignCustomerIds: bulkIds, employeeId: id }, { id });
    await controller.assign(bulk.req, bulk.res, bulk.next);
    expect(service.assignCallingCustomers).toHaveBeenCalledWith(master, expect.objectContaining({ campaignCustomerIds: bulkIds }));
    expect(bulk.res.status).toHaveBeenCalledWith(201);

    const tooMany = context({ campaignCustomerIds: [...bulkIds, '99999999-1111-4111-8111-111111111111'], employeeId: id }, { id });
    await controller.assign(tooMany.req, tooMany.res, tooMany.next);
    expect(tooMany.next).toHaveBeenCalled();
    expect(service.assignCallingCustomers).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate customer IDs and malformed assignment payloads', async () => {
    const ctx = context({ campaignCustomerIds: [secondId, secondId], employeeId: id }, { id });
    await controller.assign(ctx.req, ctx.res, ctx.next);
    expect(ctx.next).toHaveBeenCalled();
    expect(service.assignCallingCustomers).not.toHaveBeenCalled();
  });

  it('validates bounded customer-list pages and forwards their offset', async () => {
    service.listCampaignCallingCustomers.mockResolvedValueOnce([{ campaignCustomerId: secondId }]);
    const req = { params: { id }, query: { offset: '500', limit: '500' }, auth: master } as unknown as Request;
    const res = { json: vi.fn().mockReturnThis() } as unknown as Response;
    const next = vi.fn();
    await controller.campaignCustomers(req, res, next);
    expect(service.listCampaignCallingCustomers).toHaveBeenCalledWith(master, id, { offset: 500, limit: 500 });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: [{ campaignCustomerId: secondId }] }));
    expect(next).not.toHaveBeenCalled();

    const invalidReq = { ...req, query: { offset: '-1', limit: '500' } } as unknown as Request;
    await controller.campaignCustomers(invalidReq, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('forwards reassignment reason and assignment ID', async () => {
    service.reassignCallingCustomer.mockResolvedValue({ id: secondId });
    const ctx = context({ employeeId: secondId, reason: 'Coverage change' }, { assignmentId: id });
    await controller.reassign(ctx.req, ctx.res, ctx.next);
    expect(service.reassignCallingCustomer).toHaveBeenCalledWith(master, id, { employeeId: secondId, reason: 'Coverage change' });
  });

  it.each(['', ' ', 'x'])('rejects a missing or too-short reassignment reason (%j)', async reason => {
    const ctx = context({ employeeId: secondId, reason }, { assignmentId: id });
    await controller.reassign(ctx.req, ctx.res, ctx.next);
    expect(ctx.next).toHaveBeenCalled();
    expect(service.reassignCallingCustomer).not.toHaveBeenCalled();
  });

  it('returns the authenticated employee queue and progress only', async () => {
    service.listMyCallingQueue.mockResolvedValue([{ assignmentId: secondId }]);
    const queue = context({}, {}, employee);
    await controller.queue(queue.req, queue.res, queue.next);
    expect(service.listMyCallingQueue).toHaveBeenCalledWith(employee);

    service.getMyCallingProgress.mockResolvedValue({ campaignId: secondId, pausedAt: null });
    const progress = context({}, { campaignId: secondId }, employee);
    await controller.progress(progress.req, progress.res, progress.next);
    expect(service.getMyCallingProgress).toHaveBeenCalledWith(employee, secondId);
  });

  it('routes pause and resume to the signed-in employee progress service', async () => {
    service.setMyCallingProgress.mockResolvedValue({ campaignId: secondId, pausedAt: new Date() });
    const pause = context({}, { campaignId: secondId }, employee);
    await controller.pause(pause.req, pause.res, pause.next);
    expect(service.setMyCallingProgress).toHaveBeenCalledWith(employee, secondId, true);
    const resume = context({}, { campaignId: secondId }, employee);
    await controller.resume(resume.req, resume.res, resume.next);
    expect(service.setMyCallingProgress).toHaveBeenCalledWith(employee, secondId, false);
  });

  it('allows super_admin assignment permission and still forwards service scope errors', async () => {
    const fullAccess = context({}, {}, { ...master, roles: ['super_admin'], permissions: [] });
    requireCallingPermission(CALLING_PERMISSION.ASSIGN)(fullAccess.req, fullAccess.res, fullAccess.next);
    expect(fullAccess.next).toHaveBeenCalledWith();

    service.assignCallingCustomers.mockRejectedValue(new AppError(403, 'Employee outside authorized team'));
    const unauthorized = context({ campaignCustomerIds: [secondId], employeeId: id }, { id }, employee);
    await controller.assign(unauthorized.req, unauthorized.res, unauthorized.next);
    expect(unauthorized.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
