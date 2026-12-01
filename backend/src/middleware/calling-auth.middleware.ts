import type { RequestHandler } from 'express';
import type { CallingPermission } from '../constants/calling-permissions';
import { assertCallingPermission } from '../services/calling-rbac';
import { assertCallingDashboardAccess } from '../services/calling-dashboard-access';
import { AppError } from './error-handler';

export const requireCallingPermission = (permission: CallingPermission): RequestHandler => (req, _res, next) => {
  try {
    if (!req.auth) throw new AppError(401, 'Authentication required');
    assertCallingPermission(req.auth, permission);
    next();
  } catch (error) { next(error); }
};

/** The only super_admin Calling access: organization-wide, read-only reporting. */
export const requireCallingDashboardAccess: RequestHandler = (req, _res, next) => {
  try {
    if (!req.auth) throw new AppError(401, 'Authentication required');
    assertCallingDashboardAccess(req.auth);
    next();
  } catch (error) { next(error); }
};
