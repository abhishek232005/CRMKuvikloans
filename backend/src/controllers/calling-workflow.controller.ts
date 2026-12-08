import type { RequestHandler } from 'express';
import { z } from 'zod';
import { assignCallingCustomers, getMyCallingProgress, listAssignableCallingEmployees, listCampaignCallingCustomers, listMyCallingQueue, reassignCallingCustomer, setMyCallingProgress } from '../services/calling-workflow.service';

const uuid = z.string().uuid();
/** Bound a single assignment transaction; the frontend submits larger selections as sequential chunks. */
export const CALLING_ASSIGNMENT_TRANSACTION_CHUNK_SIZE = 250;
const assignInput = z.object({
  campaignCustomerIds: z.array(uuid).min(1).max(CALLING_ASSIGNMENT_TRANSACTION_CHUNK_SIZE).refine(ids => new Set(ids).size === ids.length, 'Campaign customers must be unique'),
  employeeId: uuid,
  reason: z.string().trim().max(500).optional(),
}).strict();
const reassignInput = z.object({ employeeId: uuid, reason: z.string().trim().min(2).max(500) }).strict();

export const assign: RequestHandler = async (req, res, next) => {
  try {
    const campaignId = uuid.parse(req.params.id);
    const input = assignInput.parse(req.body);
    const data = await assignCallingCustomers(req.auth!, { campaignId, ...input });
    res.status(201).json({ success: true, message: 'Campaign customers assigned', data });
  } catch (error) { next(error); }
};

export const reassign: RequestHandler = async (req, res, next) => {
  try {
    const assignmentId = uuid.parse(req.params.assignmentId);
    const input = reassignInput.parse(req.body);
    const data = await reassignCallingCustomer(req.auth!, assignmentId, input);
    res.status(201).json({ success: true, message: 'Campaign customer reassigned', data });
  } catch (error) { next(error); }
};

export const queue: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await listMyCallingQueue(req.auth!) }); }
  catch (error) { next(error); }
};

export const campaignCustomers: RequestHandler = async (req, res, next) => {
  try {
    const page = z.object({ offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(1000).default(1000) }).parse(req.query);
    res.json({ success: true, data: await listCampaignCallingCustomers(req.auth!, uuid.parse(req.params.id), page) });
  }
  catch (error) { next(error); }
};

/** Backward-compatible path; access is still bound to the required campaign scope. */
export const customers: RequestHandler = async (req, res, next) => {
  try {
    const query = z.object({ campaignId: uuid, offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(1000).default(1000) }).parse(req.query);
    res.json({ success: true, data: await listCampaignCallingCustomers(req.auth!, query.campaignId, query) });
  }
  catch (error) { next(error); }
};

export const assignableEmployees: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await listAssignableCallingEmployees(req.auth!, uuid.parse(req.params.id)) }); }
  catch (error) { next(error); }
};

export const progress: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await getMyCallingProgress(req.auth!, uuid.parse(req.params.campaignId)) }); }
  catch (error) { next(error); }
};

const changeProgress = (paused: boolean): RequestHandler => async (req, res, next) => {
  try {
    const campaignId = uuid.parse(req.params.campaignId);
    res.json({ success: true, data: await setMyCallingProgress(req.auth!, campaignId, paused) });
  } catch (error) { next(error); }
};

export const pause = changeProgress(true);
export const resume = changeProgress(false);
