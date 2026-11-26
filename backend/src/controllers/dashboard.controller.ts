import type { RequestHandler } from 'express';
import { z } from 'zod';
import { getAdminPerformance, getDashboardOverview, getMyPerformance, resolvePerformanceMonth, setCampaign, setMonthlyTarget } from '../services/dashboard.service';
import { resolveDashboardRange } from '../utils/dashboard-range';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const query = z.object({
  preset: z.enum(['today', 'last_7_days', 'last_30_days', 'this_month', 'custom']).default('last_30_days'),
  from: date,
  to: date,
});

export const overview: RequestHandler = async (req, res, next) => {
  try {
    const range = resolveDashboardRange(query.parse(req.query));
    const data = await getDashboardOverview(range, Boolean(req.auth?.permissions.includes('audit.view')));
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};
const performanceQuery = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), search: z.string().max(120).optional() });
export const mine: RequestHandler = async (req, res, next) => { try { const input = performanceQuery.parse(req.query); res.json({ success: true, data: await getMyPerformance(req.auth!, resolvePerformanceMonth(input.month)) }); } catch (error) { next(error); } };
export const adminPerformance: RequestHandler = async (req, res, next) => { try { const input = performanceQuery.parse(req.query); res.json({ success: true, data: await getAdminPerformance(resolvePerformanceMonth(input.month), input.search) }); } catch (error) { next(error); } };
export const updateTarget: RequestHandler = async (req, res, next) => { try { const input = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), customerTarget: z.number().int().min(0).max(100000), leadTarget: z.number().int().min(0).max(100000) }).parse(req.body); res.json({ success: true, data: await setMonthlyTarget(String(req.params.userId), input.month, input.customerTarget, input.leadTarget) }); } catch (error) { next(error); } };
export const updateCampaign: RequestHandler = async (req, res, next) => { try { const input = z.object({ startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), leadTarget: z.number().int().min(1).max(10_000_000) }).refine(value => value.endDate >= value.startDate, { message: 'Campaign end date must be on or after the start date', path: ['endDate'] }).parse(req.body); res.json({ success: true, data: await setCampaign(input.startDate, input.endDate, input.leadTarget) }); } catch (error) { next(error); } };
