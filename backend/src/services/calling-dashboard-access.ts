import { CALLING_PERMISSION } from '../constants/calling-permissions';
import type { AuthenticatedUser } from './auth.service';
import { AppError } from '../middleware/error-handler';
import { assertCallingPermission, hasCallingRole, isCallingOrganizationAdmin } from './calling-rbac';

/** Enforces organization-wide Calling scope for Master Admin and super_admin. */
export function assertCallingDashboardAccess(auth: AuthenticatedUser): { organizationWide: boolean } {
  assertCallingPermission(auth, CALLING_PERMISSION.REPORTS_VIEW);
  if (isCallingOrganizationAdmin(auth)) return { organizationWide: true };
  if (!hasCallingRole(auth, 'area_sales_manager')) {
    throw new AppError(403, 'Only authorized calling managers can view team performance');
  }
  return { organizationWide: false };
}
