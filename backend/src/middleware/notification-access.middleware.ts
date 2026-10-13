import type { RequestHandler } from 'express';
import { AppError } from './error-handler';

/** Notification inbox is restricted to users with an active admin role in req.auth. */
export const requireNotificationAdmin: RequestHandler = (req, _res, next) => {
  if (!req.auth) return next(new AppError(401, 'Authentication required'));
  if (!req.auth.roles.some(role => role === 'super_admin' || role === 'master_admin')) {
    return next(new AppError(403, 'Admin access is required'));
  }
  next();
};
