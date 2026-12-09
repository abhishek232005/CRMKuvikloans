import { CALLING_PERMISSION, CALLING_ROLE_PERMISSIONS, normalizeRoleCode, type CallingPermission } from '../constants/calling-permissions';
import type { AuthenticatedUser } from './auth.service';
import { AppError } from '../middleware/error-handler';

export function hasCallingRole(auth: AuthenticatedUser, roleCode: string): boolean {
  return auth.roles.some(role => normalizeRoleCode(role) === roleCode);
}

/**
 * Operational managers supervise Calling work for their own team.  Keep the
 * persisted legacy spelling too: existing user-role data uses `oanager`.
 */
export function hasCallingOperationalManagerRole(auth: AuthenticatedUser): boolean {
  return ['operation_manager', 'channel_operation_manager', 'channel_operation_oanager']
    .some(role => hasCallingRole(auth, role));
}

/** Employee Calling behavior for existing operational-manager accounts remains bound to auth.id. */
export function hasCallingEmployeeRole(auth: AuthenticatedUser): boolean {
  return hasCallingRole(auth, 'sales_executive')
    || hasCallingRole(auth, 'operation_manager')
    || hasCallingRole(auth, 'channel_operation_oanager');
}

export const CALLING_EMPLOYEE_ROLE_CODES = [
  'sales_executive', 'operation_manager', 'channel_operation_oanager',
] as const;

export function hasCallingPermission(auth: AuthenticatedUser, permission: CallingPermission): boolean {
  if (isCallingOrganizationAdmin(auth)) return CALLING_ROLE_PERMISSIONS.master_admin.includes(permission);
  return auth.permissions.includes(permission);
}

export function isCallingOrganizationAdmin(auth: AuthenticatedUser): boolean {
  return hasCallingRole(auth, 'master_admin') || hasCallingRole(auth, 'super_admin');
}

export function assertCallingPermission(auth: AuthenticatedUser, permission: CallingPermission): void {
  if (!hasCallingPermission(auth, permission)) throw new AppError(403, 'You do not have permission to perform this calling action');
  if (!isCallingOrganizationAdmin(auth) && !hasCallingRole(auth, 'area_sales_manager') && !hasCallingRole(auth, 'sales_executive') && !hasCallingOperationalManagerRole(auth)) {
    throw new AppError(403, 'This role is not authorized for calling workflows');
  }
}

export { CALLING_PERMISSION };
