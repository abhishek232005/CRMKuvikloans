import type { RequestHandler } from 'express';
import { z } from 'zod';
import { CallingCampaignScope, CallingCampaignStatus } from '../entities/calling.enums';
import { AppError } from '../middleware/error-handler';
import {
  campaignInput,
  campaignUpdateInput,
  createCallingCampaign,
  getCallingCampaign,
  listCallingCampaigns,
  updateCallingCampaign,
} from '../services/calling-campaign.service';
import { assertCampaignAccess, listCallingManageableTeams } from '../services/calling-access.service';
import { CALLING_PERMISSION } from '../constants/calling-permissions';
import { assertCallingPermission } from '../services/calling-rbac';
import { hasCallingRole } from '../services/calling-rbac';

const id = z.string().uuid();
export const isAllowedCampaignTransition = (current: CallingCampaignStatus, next: CallingCampaignStatus) => {
  const allowed: Record<CallingCampaignStatus, CallingCampaignStatus[]> = {
    [CallingCampaignStatus.DRAFT]: [CallingCampaignStatus.ACTIVE, CallingCampaignStatus.ARCHIVED],
    [CallingCampaignStatus.ACTIVE]: [CallingCampaignStatus.PAUSED, CallingCampaignStatus.COMPLETED],
    [CallingCampaignStatus.PAUSED]: [CallingCampaignStatus.ACTIVE, CallingCampaignStatus.COMPLETED, CallingCampaignStatus.ARCHIVED],
    [CallingCampaignStatus.COMPLETED]: [CallingCampaignStatus.ARCHIVED],
    [CallingCampaignStatus.ARCHIVED]: [],
  };
  return current === next || allowed[current].includes(next);
};

export const list: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await listCallingCampaigns(req.auth!) }); }
  catch (error) { next(error); }
};

export const create: RequestHandler = async (req, res, next) => {
  try {
    const input = campaignInput.parse(req.body);
    const data = await createCallingCampaign(req.auth!, input);
    res.status(201).json({ success: true, message: 'Calling campaign created', data });
  } catch (error) { next(error); }
};

export const details: RequestHandler = async (req, res, next) => {
  try { const campaignId = id.parse(req.params.id); res.json({ success: true, data: await getCallingCampaign(req.auth!, campaignId) }); }
  catch (error) { next(error); }
};

export const teamsForManagement: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await listCallingManageableTeams(req.auth!) }); }
  catch (error) { next(error); }
};

export const update: RequestHandler = async (req, res, next) => {
  try {
    const campaignId = id.parse(req.params.id);
    const input = campaignUpdateInput.parse(req.body);
    if (!Object.keys(input).length) throw new AppError(400, 'Provide at least one campaign field to update');
    const data = await updateCallingCampaign(req.auth!, campaignId, input);
    res.json({ success: true, message: 'Calling campaign updated', data });
  } catch (error) { next(error); }
};

export const status: RequestHandler = async (req, res, next) => {
  try {
    const campaignId = id.parse(req.params.id);
    const { status: nextStatus } = z.object({ status: z.nativeEnum(CallingCampaignStatus) }).parse(req.body);
    assertCallingPermission(req.auth!, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
    const current = await assertCampaignAccess(req.auth!, campaignId, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
    if (hasCallingRole(req.auth!, 'area_sales_manager')) throw new AppError(403, 'ASM cannot change campaign status');
    if (!isAllowedCampaignTransition(current.status, nextStatus)) throw new AppError(409, `Campaign cannot transition from ${current.status} to ${nextStatus}`);
    const data = await updateCallingCampaign(req.auth!, campaignId, { status: nextStatus });
    res.json({ success: true, message: `Campaign status changed from ${current.status} to ${nextStatus}`, data });
  } catch (error) { next(error); }
};

export const teams: RequestHandler = async (req, res, next) => {
  try {
    const campaignId = id.parse(req.params.id);
    const { teamIds } = z.object({ teamIds: z.array(z.string().uuid()).max(100) }).parse(req.body);
    assertCallingPermission(req.auth!, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
    await assertCampaignAccess(req.auth!, campaignId, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
    if (hasCallingRole(req.auth!, 'area_sales_manager')) throw new AppError(403, 'ASM cannot change campaign team scope');
    const data = await updateCallingCampaign(req.auth!, campaignId, { teamIds, scopeType: CallingCampaignScope.TEAMS });
    res.json({ success: true, message: 'Campaign team scope updated', data });
  } catch (error) { next(error); }
};


