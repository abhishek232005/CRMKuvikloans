import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALLING_PERMISSION } from '../constants/calling-permissions';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  campaignsFind: vi.fn(),
  campaignsFindBy: vi.fn(),
  importedRows: vi.fn(),
  assertCampaignAccess: vi.fn(),
  authorizedTeamIds: vi.fn(),
  listVisibleCampaignIds: vi.fn(),
  decryptField: vi.fn((value: string) => `decrypted:${value}`),
}));
vi.mock('../config/data-source', () => ({ AppDataSource: {
  query: mocks.query,
  getRepository: (entity: { name?: string }) => entity.name === 'CallingCampaign'
    ? { find: mocks.campaignsFind, findBy: mocks.campaignsFindBy }
    : { createQueryBuilder: () => ({ select() { return this; }, addSelect() { return this; }, where() { return this; }, groupBy() { return this; }, getRawMany: mocks.importedRows }) },
} }));
vi.mock('../services/calling-dashboard-access', () => ({
  assertCallingDashboardAccess: (auth: { roles: string[] }) => ({ organizationWide: auth.roles.some(role => ['master_admin', 'super_admin'].includes(role)) }),
}));
vi.mock('../entities/calling.entities', () => ({ CallingCampaign: class CallingCampaign {}, CallingCampaignCustomer: class CallingCampaignCustomer {} }));
vi.mock('../services/calling-access.service', () => ({
  assertCampaignAccess: mocks.assertCampaignAccess,
  authorizedTeamIds: mocks.authorizedTeamIds,
  listVisibleCampaignIds: mocks.listVisibleCampaignIds,
}));
vi.mock('../utils/field-crypto', () => ({ decryptField: mocks.decryptField }));

import { CallingCampaign } from '../entities/calling.entities';
import { getCallingDashboardReport } from '../services/calling-dashboard-report.service';

const campaign = { id: '22222222-2222-4222-8222-222222222222', code: 'DEMO-REMARKS', name: 'Synthetic remarks campaign' };
const teamId = '55555555-5555-4555-8555-555555555555';
const syntheticCalls = Array.from({ length: 10 }, (_, index) => ({
  attemptId: `attempt-${index + 1}`, campaignCustomerId: `campaign-customer-${index + 1}`, assignmentId: `assignment-${index + 1}`,
  campaignId: campaign.id, campaignCode: campaign.code, campaignName: campaign.name, customerId: `customer-${index + 1}`,
  customerName: `Synthetic Customer ${index + 1}`, mobile: `90000000${String(index + 1).padStart(2, '0')}`,
  employeeId: '66666666-6666-4666-8666-666666666666', employeeName: 'Synthetic Employee',
  callDateTime: new Date(`2026-11-${String(index + 1).padStart(2, '0')}T10:00:00Z`), connectionStatus: 'CONNECTED',
  outcome: index % 2 ? 'NOT_INTERESTED' : 'INTERESTED', callbackAt: null, remarksEncrypted: `cipher-${index + 1}`,
}));

describe('Calling dashboard customer remark details', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.campaignsFind.mockResolvedValue([campaign]);
    mocks.campaignsFindBy.mockResolvedValue([campaign]);
    mocks.importedRows.mockResolvedValue([{ campaignId: campaign.id, total: '10' }]);
    mocks.assertCampaignAccess.mockResolvedValue(campaign);
    mocks.authorizedTeamIds.mockResolvedValue([teamId]);
    mocks.listVisibleCampaignIds.mockResolvedValue(null);
    mocks.query.mockImplementation(async (sql: string) => sql.includes('a.id AS attemptId') ? syntheticCalls : [{
      campaignId: campaign.id, campaignCode: campaign.code, campaignName: campaign.name,
      employeeId: '66666666-6666-4666-8666-666666666666', employeeName: 'Synthetic Employee',
      assignedCustomers: '10', callsCompleted: '10', connectedCalls: '10', interestedCustomers: '5', notInterestedCustomers: '5', pendingCalls: '0', callbackCount: '0',
    }]);
  });

  it('returns all ten separately encrypted customer remarks in the scoped report', async () => {
    const auth = { id: '11111111-1111-4111-8111-111111111111', roles: ['master_admin'], permissions: [CALLING_PERMISSION.REPORTS_VIEW] } as never;
    const report = await getCallingDashboardReport(auth);
    expect(report.customerCalls).toHaveLength(10);
    expect(report.customerCalls.map(row => row.remarks)).toEqual(Array.from({ length: 10 }, (_, index) => `decrypted:cipher-${index + 1}`));
    expect(report.customerCalls[0]).toMatchObject({ customerName: 'Synthetic Customer 1', mobile: '9000000001', employeeName: 'Synthetic Employee', connectionStatus: 'CONNECTED', outcome: 'INTERESTED' });
  });

  it('returns the same organization-wide customer remarks for Master Admin and Super Admin', async () => {
    const master = await getCallingDashboardReport({ id: 'master', roles: ['master_admin'] } as never);
    const superAdmin = await getCallingDashboardReport({ id: 'super', roles: ['super_admin'] } as never);
    expect(superAdmin.customerCalls).toEqual(master.customerCalls);
  });

  it('adds employee team scope to customer remark queries for ASM reports', async () => {
    mocks.listVisibleCampaignIds.mockResolvedValue([campaign.id]);
    const auth = { id: '77777777-7777-4777-8777-777777777777', roles: ['area_sales_manager'], permissions: [CALLING_PERMISSION.REPORTS_VIEW] } as never;
    await getCallingDashboardReport(auth);
    const detailQuery = mocks.query.mock.calls.find(([sql]) => String(sql).includes('a.id AS attemptId'));
    expect(detailQuery?.[0]).toContain('u.team_id IN (?)');
    expect(detailQuery?.[1]).toContain(teamId);
  });
});

