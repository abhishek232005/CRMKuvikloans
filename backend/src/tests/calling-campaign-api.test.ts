import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AppError } from '../middleware/error-handler';
import { CallingCampaignScope, CallingCampaignStatus } from '../entities/calling.enums';

const service = vi.hoisted(() => ({
  createCallingCampaign: vi.fn(), listCallingCampaigns: vi.fn(), getCallingCampaign: vi.fn(),
  updateCallingCampaign: vi.fn(),
}));

vi.mock('../services/calling-campaign.service', async () => ({
  ...(await import('../services/calling-campaign.validation')),
  ...service,
}));

vi.mock('../services/calling-access.service', () => ({
  assertCampaignAccess: vi.fn(),
}));

import * as controller from '../controllers/calling-campaign.controller';
import { campaignInput } from '../services/calling-campaign.validation';

const user = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@test.local', roles: ['master_admin'], permissions: ['calling.campaigns.manage'] };
function context(body: unknown = {}, params: Record<string, string> = {}, auth = user) {
  const req = { body, params, auth } as unknown as Request;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;
  const next = vi.fn();
  return { req, res, next };
}

describe('calling campaign APIs', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a campaign and returns 201', async () => {
    const result = { id: 'campaign-1', code: 'JULY-PL', scopeType: CallingCampaignScope.ORGANIZATION };
    service.createCallingCampaign.mockResolvedValue(result);
    const ctx = context({ code: 'JULY-PL', name: 'July Personal Loan', loanType: 'Personal Loan' });
    await controller.create(ctx.req, ctx.res, ctx.next);
    expect(service.createCallingCampaign).toHaveBeenCalledWith(user, expect.objectContaining({ code: 'JULY-PL' }));
    expect(ctx.res.status).toHaveBeenCalledWith(201);
    expect(ctx.res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, data: result }));
    expect(ctx.next).not.toHaveBeenCalled();
  });

  it('rejects invalid dates and duplicate team IDs during input validation', () => {
    expect(() => campaignInput.parse({ code: 'BAD', name: 'Bad dates', loanType: 'Personal Loan', startsOn: '2026-07-20', endsOn: '2026-07-01' })).toThrow();
    expect(() => campaignInput.parse({ code: 'BAD', name: 'Duplicate teams', loanType: 'Personal Loan', teamIds: [user.id, user.id] })).toThrow();
    expect(() => campaignInput.parse({ code: 'BAD', name: 'Skipped status', loanType: 'Personal Loan', status: CallingCampaignStatus.ACTIVE })).toThrow();
  });

  it('forwards duplicate code conflicts from the service as API failures', async () => {
    service.createCallingCampaign.mockRejectedValue(new AppError(409, 'A calling campaign with this code already exists'));
    const ctx = context({ code: 'JULY-PL', name: 'July Personal Loan', loanType: 'Personal Loan' });
    await controller.create(ctx.req, ctx.res, ctx.next);
    expect(ctx.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409 }));
  });

  it('lists and returns campaign details', async () => {
    service.listCallingCampaigns.mockResolvedValue([{ id: 'campaign-1' }]);
    const listCtx = context();
    await controller.list(listCtx.req, listCtx.res, listCtx.next);
    expect(listCtx.res.json).toHaveBeenCalledWith({ success: true, data: [{ id: 'campaign-1' }] });

    service.getCallingCampaign.mockResolvedValue({ id: user.id });
    const detailCtx = context({}, { id: user.id });
    await controller.details(detailCtx.req, detailCtx.res, detailCtx.next);
    expect(service.getCallingCampaign).toHaveBeenCalledWith(user, user.id);
  });

  it('updates campaign fields and status; rejects invalid transition', async () => {
    service.updateCallingCampaign.mockResolvedValue({ id: user.id, status: CallingCampaignStatus.PAUSED });
    const updateCtx = context({ name: 'Updated name' }, { id: user.id });
    await controller.update(updateCtx.req, updateCtx.res, updateCtx.next);
    expect(service.updateCallingCampaign).toHaveBeenCalledWith(user, user.id, { name: 'Updated name' });

    service.updateCallingCampaign.mockResolvedValue({ id: user.id, status: CallingCampaignStatus.PAUSED });
    const statusCtx = context({ status: CallingCampaignStatus.PAUSED }, { id: user.id });
    const access = await import('../services/calling-access.service');
    vi.mocked(access.assertCampaignAccess).mockResolvedValue({ id: user.id, status: CallingCampaignStatus.ACTIVE } as never);
    await controller.status(statusCtx.req, statusCtx.res, statusCtx.next);
    expect(service.updateCallingCampaign).toHaveBeenCalledWith(user, user.id, { status: CallingCampaignStatus.PAUSED });
    expect(controller.isAllowedCampaignTransition(CallingCampaignStatus.ARCHIVED, CallingCampaignStatus.ACTIVE)).toBe(false);
    expect(controller.isAllowedCampaignTransition(CallingCampaignStatus.ACTIVE, CallingCampaignStatus.PAUSED)).toBe(true);
  });

  it('rejects status changes through the general update API', async () => {
    const ctx = context({ name: 'Updated name', status: CallingCampaignStatus.ARCHIVED }, { id: user.id });
    await controller.update(ctx.req, ctx.res, ctx.next);
    expect(ctx.next).toHaveBeenCalled();
    expect(service.updateCallingCampaign).not.toHaveBeenCalled();
  });

  it('blocks ASM from archiving or completing a campaign', async () => {
    const asm = { ...user, roles: ['area_sales_manager'] };
    const ctx = context({ status: CallingCampaignStatus.ARCHIVED }, { id: user.id }, asm);
    const access = await import('../services/calling-access.service');
    vi.mocked(access.assertCampaignAccess).mockResolvedValue({ id: user.id, status: CallingCampaignStatus.PAUSED } as never);
    await controller.status(ctx.req, ctx.res, ctx.next);
    expect(ctx.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    expect(service.updateCallingCampaign).not.toHaveBeenCalled();
  });

  it('requires a campaign code on create and forwards unknown campaign errors', async () => {
    const invalid = context({ name: 'No code', loanType: 'Personal Loan' });
    await controller.create(invalid.req, invalid.res, invalid.next);
    expect(invalid.next).toHaveBeenCalled();
    expect(service.createCallingCampaign).not.toHaveBeenCalled();

    service.getCallingCampaign.mockRejectedValue(new AppError(404, 'Calling campaign not found'));
    const missing = context({}, { id: user.id });
    await controller.details(missing.req, missing.res, missing.next);
    expect(missing.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  });

  it('validates UUIDs and forwards unauthorized scope failures', async () => {
    const invalidId = context({}, { id: 'not-a-uuid' });
    await controller.details(invalidId.req, invalidId.res, invalidId.next);
    expect(invalidId.next).toHaveBeenCalled();

    service.updateCallingCampaign.mockRejectedValue(new AppError(403, 'You do not have access to this calling campaign'));
    const forbidden = context({ name: 'Attempted update' }, { id: user.id });
    await controller.update(forbidden.req, forbidden.res, forbidden.next);
    expect(forbidden.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
