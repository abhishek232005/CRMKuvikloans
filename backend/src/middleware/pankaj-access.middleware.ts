import type { RequestHandler } from 'express';
import { AppError } from './error-handler';

/** Pankaj Kumawat is restricted to customer and lead APIs, regardless of role permissions. */
export const restrictPankajApi: RequestHandler = (req, _res, next) => {
  if (req.auth?.email?.toLowerCase() !== 'pankaj.kumawat@kuvikloans.com') return next();
  // The performance API still authenticates, checks permissions and applies the
  // same ownership scope; this only permits the route through this module gate.
  const allowed = ['/customers', '/leads', '/reference-data', '/customer-reference-data', '/dashboard/performance'];
  if (!allowed.some(path => req.path === path || req.path.startsWith(`${path}/`)))
    return next(new AppError(403, 'This module is not available to this account'));
  if (/^\/customers\/[^/]+\/(loans|audit-history)$/.test(req.path))
    return next(new AppError(403, 'This module is not available to this account'));
  next();
};
