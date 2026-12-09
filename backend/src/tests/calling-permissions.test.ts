import { describe, expect, it, vi } from 'vitest';
import type { QueryRunner } from 'typeorm';
import { CALLING_PERMISSION, CALLING_ROLE_PERMISSIONS, normalizeRoleCode } from '../constants/calling-permissions';
import { CallingSystemPermissions1795761000001 } from '../migrations/1795761000001-CallingSystemPermissions';
import { assertCallingPermission, hasCallingEmployeeRole, hasCallingOperationalManagerRole, hasCallingRole } from '../services/calling-rbac';
import { assertCallingDashboardAccess } from '../services/calling-dashboard-access';
import { requireCallingDashboardAccess } from '../middleware/calling-auth.middleware';
import { AppError } from '../middleware/error-handler';
import type { AuthenticatedUser } from '../services/auth.service';
import { callingCampaignMetricEmployeeId } from '../services/calling-campaign-metrics-scope';

const auth = (roles: string[], permissions: string[] = []) => ({ id: 'user-1', email: 'test@example.com', roles, permissions }) as AuthenticatedUser;

describe('calling role and permission boundaries', () => {
  it('normalizes the deployed mixed-case ASM role key', () => {
    expect(normalizeRoleCode('Area_sales_manager')).toBe('area_sales_manager');
    expect(hasCallingRole(auth(['Area_sales_manager']), 'area_sales_manager')).toBe(true);
  });

  it('allows the deployed operational-manager role codes only for their granted Calling permissions', () => {
    const jyoti = auth(['Operation_manager'], [CALLING_PERMISSION.CAMPAIGNS_VIEW, CALLING_PERMISSION.HISTORY_VIEW, CALLING_PERMISSION.CALLBACKS_MANAGE]);
    const disha = auth(['Channel_operation_oanager'], [CALLING_PERMISSION.CAMPAIGNS_VIEW, CALLING_PERMISSION.HISTORY_VIEW, CALLING_PERMISSION.CALLBACKS_MANAGE]);
    expect(hasCallingOperationalManagerRole(jyoti)).toBe(true);
    expect(hasCallingOperationalManagerRole(disha)).toBe(true);
    expect(hasCallingEmployeeRole(jyoti)).toBe(true);
    expect(hasCallingEmployeeRole(disha)).toBe(true);
    for (const user of [jyoti, disha]) {
      expect(() => assertCallingPermission(user, CALLING_PERMISSION.CALLBACKS_MANAGE)).not.toThrow();
      expect(() => assertCallingPermission(user, CALLING_PERMISSION.HISTORY_VIEW)).not.toThrow();
      expect(() => assertCallingPermission(user, CALLING_PERMISSION.ASSIGN)).toThrow(AppError);
    }
    expect(hasCallingEmployeeRole(auth(['area_sales_manager']))).toBe(false);
    expect(hasCallingEmployeeRole(auth(['super_admin']))).toBe(false);
    expect(hasCallingEmployeeRole(auth(['channel_operation_manager']))).toBe(false);
  });

  it('scopes Calling campaign metrics to the employee while keeping admins organization-wide', () => {
    const jyoti = { ...auth(['Operation_manager']), id: 'jyoti-id' };
    const fardeen = { ...auth(['sales_executive']), id: 'fardeen-id' };
    const adminWithAdditionalRole = { ...auth(['super_admin', 'sales_executive']), id: 'admin-id' };
    expect(callingCampaignMetricEmployeeId(jyoti)).toBe('jyoti-id');
    expect(callingCampaignMetricEmployeeId(fardeen)).toBe('fardeen-id');
    expect(callingCampaignMetricEmployeeId(adminWithAdditionalRole)).toBeUndefined();
    expect(callingCampaignMetricEmployeeId(auth(['area_sales_manager']))).toBeUndefined();
  });

  it('grants master_admin and super_admin identical full Calling permissions', () => {
    const master = auth(['master_admin']);
    const superAdmin = auth(['super_admin']);
    expect(CALLING_ROLE_PERMISSIONS.super_admin).toEqual(CALLING_ROLE_PERMISSIONS.master_admin);
    for (const permission of Object.values(CALLING_PERMISSION)) {
      expect(() => assertCallingPermission(master, permission)).not.toThrow();
      expect(() => assertCallingPermission(superAdmin, permission)).not.toThrow();
    }
  });

  it('grants super_admin organization-wide dashboard access', () => {
    const user = auth(['super_admin']);
    expect(assertCallingDashboardAccess(user)).toEqual({ organizationWide: true });
  });

  it('does not grant Calling permissions to a generic admin role', () => {
    const writePermissions = Object.values(CALLING_PERMISSION);
    const genericAdmin = auth(['admin'], writePermissions);
    for (const permission of writePermissions) expect(() => assertCallingPermission(genericAdmin, permission)).toThrow(AppError);
    const unrelatedRole = auth(['sales_manager'], writePermissions);
    for (const permission of writePermissions) expect(() => assertCallingPermission(unrelatedRole, permission)).toThrow(AppError);
  });

  it('allows the dashboard middleware for super_admin and blocks it for ungranted roles', () => {
    const invoke = (user?: AuthenticatedUser) => {
      const req = { auth: user } as unknown as import('express').Request;
      const next = vi.fn();
      requireCallingDashboardAccess(req, {} as import('express').Response, next);
      return next;
    };
    expect(invoke(auth(['super_admin']))).toHaveBeenCalledWith();
    expect(invoke(auth(['sales_executive']))).toHaveBeenCalledWith(expect.any(AppError));
    expect(invoke()).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
  });

  it('keeps team dashboard scope and report permission checks for ASM', () => {
    expect(assertCallingDashboardAccess(auth(['area_sales_manager'], [CALLING_PERMISSION.REPORTS_VIEW]))).toEqual({ organizationWide: false });
    expect(() => assertCallingDashboardAccess(auth(['sales_executive'], [CALLING_PERMISSION.REPORTS_VIEW]))).toThrow(AppError);
  });

  it('keeps ASM and employee permissions scoped', () => {
    expect(CALLING_ROLE_PERMISSIONS.area_sales_manager).toContain(CALLING_PERMISSION.ASSIGN);
    expect(CALLING_ROLE_PERMISSIONS.area_sales_manager).not.toContain(CALLING_PERMISSION.IMPORT);
    expect(CALLING_ROLE_PERMISSIONS.sales_executive).toContain(CALLING_PERMISSION.ATTEMPTS_CREATE);
    expect(CALLING_ROLE_PERMISSIONS.super_admin).toContain(CALLING_PERMISSION.CAMPAIGNS_MANAGE);
    expect(CALLING_ROLE_PERMISSIONS.super_admin).toContain(CALLING_PERMISSION.ASSIGN);
    expect(CALLING_ROLE_PERMISSIONS.super_admin).toContain(CALLING_PERMISSION.REPORTS_VIEW);
  });

  it('grants Calling permissions to existing organization-admin roles without creating admin', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const runner = { query } as unknown as QueryRunner;
    await new CallingSystemPermissions1795761000001().up(runner);
    const grants = query.mock.calls.filter(([sql]) => String(sql).includes('INSERT IGNORE INTO role_permissions'));
    const grantedRoleCodes = grants.map(([, params]) => (params as string[]).at(-1));
    expect(grantedRoleCodes).toEqual(['master_admin', 'super_admin', 'area_sales_manager', 'sales_executive']);
    expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT IGNORE INTO roles'))).toBe(false);
  });
});
