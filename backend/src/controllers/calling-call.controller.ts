import type { RequestHandler } from 'express';
import { z } from 'zod';
import { CallingConnectionResult, CallingInterestStatus } from '../entities/calling.enums';
import { AppError } from '../middleware/error-handler';
import { getCallingAttemptHistory, listCallingCallbacks, saveCallingAttemptResult, startCallingAttempt } from '../services/calling-call.service';
import type { CallingCallbackFilter } from '../services/calling-callback-state';

const uuid = z.string().uuid();
const startSchema = z.object({ submissionKey: z.string().min(16).max(100) }).strict();
const resultSchema = z.object({
  connectionResult: z.nativeEnum(CallingConnectionResult),
  interestStatus: z.nativeEnum(CallingInterestStatus),
  callbackAt: z.coerce.date().optional(),
  remarks: z.string().max(2000).optional(),
}).strict();
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AppError(400, 'Invalid calling request', parsed.error.flatten());
  return parsed.data;
};
export const start: RequestHandler = async (req, res, next) => {
  try { const assignmentId = uuid.parse(req.params.assignmentId); const body = parse(startSchema, req.body); res.status(201).json({ success: true, data: await startCallingAttempt(req.auth!, { assignmentId, ...body }) }); }
  catch (error) { next(error); }
};
export const result: RequestHandler = async (req, res, next) => {
  try { const id = uuid.parse(req.params.attemptId); const body = parse(resultSchema, req.body); res.json({ success: true, data: await saveCallingAttemptResult(req.auth!, id, body) }); }
  catch (error) { next(error); }
};
export const history: RequestHandler = async (req, res, next) => {
  try { const id = uuid.parse(req.params.campaignCustomerId); res.json({ success: true, data: await getCallingAttemptHistory(req.auth!, id) }); }
  catch (error) { next(error); }
};
export const callbacks: RequestHandler = async (req, res, next) => {
  try {
    const status = z.enum(['all', 'upcoming', 'overdue', 'completed']).default('all').parse(req.query.status) as CallingCallbackFilter;
    res.json({ success: true, data: await listCallingCallbacks(req.auth!, status) });
  }
  catch (error) { next(error); }
};
