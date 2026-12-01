import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { CALLING_PERMISSION } from '../constants/calling-permissions';

const reportService = vi.hoisted(() => ({ getCallingPerformance: vi.fn(), getCallingDashboardReport: vi.fn() }));
vi.mock('../services/calling-report.service', () => reportService);
vi.mock('../services/calling-dashboard-report.service', () => ({ getCallingDashboardReport: reportService.getCallingDashboardReport }));

import * as controller from '../controllers/calling-report.controller';
import { requireCallingPermission } from '../middleware/calling-auth.middleware';

const master = { id: '11111111-1111-4111-8111-111111111111', email: 'master@example.test', roles: ['master_admin'], permissions: [CALLING_PERMISSION.REPORTS_VIEW, CALLING_PERMISSION.REPORTS_EXPORT] };
const superAdmin = { id: '33333333-3333-4333-8333-333333333333', email: 'root@example.test', roles: ['super_admin'], permissions: [] };
const employee = { id: '44444444-4444-4444-8444-444444444444', email: 'employee@example.test', roles: ['sales_executive'], permissions: [] };
function context(auth = master) {
  const req = { auth, query: {} } as unknown as Request;
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() } as unknown as Response;
  return { req, res, next: vi.fn() };
}
describe('Calling performance APIs', () => {
  beforeEach(() => vi.clearAllMocks());
  it('returns performance rows from the permission-scoped service', async () => {
    reportService.getCallingPerformance.mockResolvedValue([{ employeeId: master.id, attempts: 4 }]);
    const ctx = context(); await controller.performance(ctx.req, ctx.res, ctx.next);
    expect(reportService.getCallingPerformance).toHaveBeenCalledWith(master);
    expect(ctx.res.json).toHaveBeenCalledWith({ success: true, data: [{ employeeId: master.id, attempts: 4 }] });
    expect(ctx.next).not.toHaveBeenCalled();
  });
  it('returns the team dashboard report using validated scoped filters', async () => {
    const result = { summary: { totalImportedCustomers: 8 }, employees: [] };
    reportService.getCallingDashboardReport.mockResolvedValue(result);
    const ctx = context();
    (ctx.req as Request & { query: Record<string, unknown> }).query = { campaignId: '22222222-2222-4222-8222-222222222222', from: '2026-11-01', to: '2026-11-28' };
    await controller.teamDashboard(ctx.req, ctx.res, ctx.next);
    expect(reportService.getCallingDashboardReport).toHaveBeenCalledWith(master, { campaignId: '22222222-2222-4222-8222-222222222222', from: '2026-11-01', to: '2026-11-28' });
    expect(ctx.res.json).toHaveBeenCalledWith({ success: true, data: result });
    expect(ctx.next).not.toHaveBeenCalled();
  });
  it('serves the organization-wide team dashboard request for super_admin', async () => {
    const result = { campaigns: [{ id: 'campaign-1', code: 'ORG', name: 'Org campaign' }], employees: [], summary: { totalImportedCustomers: 0 } };
    reportService.getCallingDashboardReport.mockResolvedValue(result);
    const ctx = context(superAdmin);
    await controller.teamDashboard(ctx.req, ctx.res, ctx.next);
    expect(reportService.getCallingDashboardReport).toHaveBeenCalledWith(superAdmin, {});
    expect(ctx.res.json).toHaveBeenCalledWith({ success: true, data: result });
    expect(ctx.next).not.toHaveBeenCalled();
  });
  it('rejects invalid dashboard date and UUID filters', async () => {
    const invalidDate = context();
    (invalidDate.req as Request & { query: Record<string, unknown> }).query = { from: '2026-02-31' };
    await controller.teamDashboard(invalidDate.req, invalidDate.res, invalidDate.next);
    expect(reportService.getCallingDashboardReport).not.toHaveBeenCalled();
    expect(invalidDate.next).toHaveBeenCalledWith(expect.anything());
    const invalidCampaign = context();
    (invalidCampaign.req as Request & { query: Record<string, unknown> }).query = { campaignId: 'bad-id' };
    await controller.teamDashboard(invalidCampaign.req, invalidCampaign.res, invalidCampaign.next);
    expect(reportService.getCallingDashboardReport).not.toHaveBeenCalled();
    expect(invalidCampaign.next).toHaveBeenCalledWith(expect.anything());
  });
  it('uses the exact dashboard filters for Excel export', async () => {
    reportService.getCallingDashboardReport.mockResolvedValue({
      campaigns: [{ id: '22222222-2222-4222-8222-222222222222', code: 'E2E', name: 'Filtered' }],
      summary: { totalImportedCustomers: 1, totalAssignedCustomers: 1, totalCallsRecorded: 1, connectedCalls: 1, interestedCustomers: 1, notInterestedCustomers: 0, pendingCalls: 0, upcomingCallbacks: 0 },
      employees: [{ campaignId: '22222222-2222-4222-8222-222222222222', campaignCode: 'E2E', campaignName: 'Filtered', employeeId: '33333333-3333-4333-8333-333333333333', employeeName: 'Synthetic Employee', assignedCustomers: 1, callsCompleted: 1, connectedCalls: 1, interestedCustomers: 1, notInterestedCustomers: 0, pendingCalls: 0, callbackCount: 0, completionPercent: 100 }],
    });
    const ctx = context();
    (ctx.req as Request & { query: Record<string, unknown> }).query = { campaignId: '22222222-2222-4222-8222-222222222222', employeeId: '33333333-3333-4333-8333-333333333333', from: '2026-11-01', to: '2026-11-28' };
    await controller.exportPerformance(ctx.req, ctx.res, ctx.next);
    expect(reportService.getCallingDashboardReport).toHaveBeenCalledWith(master, { campaignId: '22222222-2222-4222-8222-222222222222', employeeId: '33333333-3333-4333-8333-333333333333', from: '2026-11-01', to: '2026-11-28' });
    expect(ctx.res.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename="calling-performance.xlsx"');
    expect(ctx.res.send).toHaveBeenCalledWith(expect.any(Buffer));
    expect(ctx.next).not.toHaveBeenCalled();
  }, 15000);

  it('rejects invalid Excel export filter values', async () => {
    const ctx = context();
    (ctx.req as Request & { query: Record<string, unknown> }).query = { from: '2026-02-31' };
    await controller.exportPerformance(ctx.req, ctx.res, ctx.next);
    expect(reportService.getCallingDashboardReport).not.toHaveBeenCalled();
    expect(ctx.next).toHaveBeenCalledWith(expect.anything());
  });

  it('denies missing report export permission', async () => {
    const denied = context(employee);
    requireCallingPermission(CALLING_PERMISSION.REPORTS_EXPORT)(denied.req, denied.res, denied.next);
    expect(denied.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
