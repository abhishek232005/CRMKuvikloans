import { In, IsNull } from 'typeorm';
import { AppDataSource } from '../config/data-source';
import { CALLING_PERMISSION } from '../constants/calling-permissions';
import { CallingCampaign, CallingCampaignCustomer } from '../entities/calling.entities';
import type { AuthenticatedUser } from './auth.service';
import { assertCampaignAccess, authorizedTeamIds, listVisibleCampaignIds } from './calling-access.service';
import { AppError } from '../middleware/error-handler';
import { assertCallingDashboardAccess } from './calling-dashboard-access';
import { decryptField } from '../utils/field-crypto';

export type CallingDashboardFilters = { campaignId?: string; employeeId?: string; from?: string; to?: string };
export type CallingDashboardEmployeeRow = {
  campaignId: string; campaignCode: string; campaignName: string; employeeId: string; employeeName: string;
  assignedCustomers: number; callsCompleted: number; connectedCalls: number; interestedCustomers: number;
  notInterestedCustomers: number; pendingCalls: number; callbackCount: number; completionPercent: number;
};
export type CallingCustomerCallRow = {
  attemptId: string; campaignCustomerId: string; assignmentId: string; campaignId: string; campaignCode: string; campaignName: string;
  customerId: string; customerName: string; mobile: string; employeeId: string; employeeName: string; callDateTime: Date | string;
  connectionStatus: string | null; outcome: string | null; callbackAt: Date | string | null; remarks: string | null;
};
export type CallingDashboardReport = {
  campaigns: Array<{ id: string; code: string; name: string }>;
  summary: {
    totalImportedCustomers: number; totalAssignedCustomers: number; totalCallsRecorded: number;
    connectedCalls: number; interestedCustomers: number; notInterestedCustomers: number;
    pendingCalls: number; upcomingCallbacks: number;
  };
  employees: CallingDashboardEmployeeRow[];
  customerCalls: CallingCustomerCallRow[];
};

function emptyReport(): CallingDashboardReport {
  return { summary: { totalImportedCustomers: 0, totalAssignedCustomers: 0, totalCallsRecorded: 0, connectedCalls: 0, interestedCustomers: 0, notInterestedCustomers: 0, pendingCalls: 0, upcomingCallbacks: 0 }, employees: [], customerCalls: [], campaigns: [] };
}

function toCount(value: unknown) { return Number(value) || 0; }

export async function getCallingDashboardReport(auth: AuthenticatedUser, filters: CallingDashboardFilters = {}): Promise<CallingDashboardReport> {
  const { organizationWide } = assertCallingDashboardAccess(auth);
  if (filters.from && filters.to && filters.from > filters.to) throw new AppError(400, 'Start date must be on or before end date');

  const visibleIds = organizationWide ? null : await listVisibleCampaignIds(auth);
  if (visibleIds && !visibleIds.length) return emptyReport();
  if (filters.campaignId && visibleIds && !visibleIds.includes(filters.campaignId)) throw new AppError(403, 'Campaign is outside your authorized scope');
  const campaignRepository = AppDataSource.getRepository(CallingCampaign);
  const campaigns = filters.campaignId
    ? organizationWide
      ? [await campaignRepository.findOneBy({ id: filters.campaignId, deletedAt: IsNull() })].filter((campaign): campaign is CallingCampaign => Boolean(campaign))
      : [await assertCampaignAccess(auth, filters.campaignId, CALLING_PERMISSION.REPORTS_VIEW)]
    : visibleIds === null
      ? await campaignRepository.find({ where: { deletedAt: IsNull() } })
      : await campaignRepository.findBy({ id: In(visibleIds) });
  if (filters.campaignId && organizationWide && !campaigns.length) throw new AppError(404, 'Calling campaign not found');
  if (!campaigns.length) return emptyReport();

  const campaignIds: string[] = [];
  const scopeTerms: string[] = [];
  const scopeParameters: unknown[] = [];
  const teamByCampaign = new Map<string, string[] | null>();
  for (const campaign of campaigns) {
    if (!organizationWide) await assertCampaignAccess(auth, campaign.id, CALLING_PERMISSION.REPORTS_VIEW);
    const teamIds = organizationWide ? null : await authorizedTeamIds(auth, campaign);
    teamByCampaign.set(campaign.id, teamIds);
    campaignIds.push(campaign.id);
    if (teamIds === null) {
      scopeTerms.push('(cc.campaign_id = ?)');
      scopeParameters.push(campaign.id);
    } else if (teamIds.length) {
      scopeTerms.push(`(cc.campaign_id = ? AND (ass.id IS NULL OR u.team_id IN (${teamIds.map(() => '?').join(',')})))`);
      scopeParameters.push(campaign.id, ...teamIds);
    }
  }
  if (!scopeTerms.length) return { ...emptyReport(), campaigns: campaigns.map(({ id, code, name }) => ({ id, code, name })) };

  const attemptDateTerms: string[] = [];
  const attemptDateParams: unknown[] = [];
  if (filters.from) { attemptDateTerms.push('a.call_initiated_at >= ?'); attemptDateParams.push(`${filters.from} 00:00:00`); }
  if (filters.to) { attemptDateTerms.push('a.call_initiated_at < DATE_ADD(?, INTERVAL 1 DAY)'); attemptDateParams.push(`${filters.to} 00:00:00`); }
  const attemptDateJoin = attemptDateTerms.length ? ` AND ${attemptDateTerms.join(' AND ')}` : '';
  const employeeFilter = filters.employeeId ? ' AND u.id = ?' : '';
  const employeeParams = filters.employeeId ? [filters.employeeId] : [];

  const rows = await AppDataSource.query(
    `SELECT c.id AS campaignId, c.code AS campaignCode, c.name AS campaignName,
       u.id AS employeeId, CONCAT(u.first_name, ' ', COALESCE(u.last_name, '')) AS employeeName,
       COUNT(DISTINCT cc.id) AS assignedCustomers,
       COUNT(DISTINCT a.id) AS callsCompleted,
       COUNT(DISTINCT CASE WHEN a.connection_result = 'CONNECTED' THEN a.id END) AS connectedCalls,
       COUNT(DISTINCT CASE WHEN a.interest_status IN ('INTERESTED','QUALIFIED') THEN cc.id END) AS interestedCustomers,
       COUNT(DISTINCT CASE WHEN a.interest_status = 'NOT_INTERESTED' THEN cc.id END) AS notInterestedCustomers,
       COUNT(DISTINCT CASE WHEN NOT EXISTS (
         SELECT 1 FROM calling_attempts completed
         WHERE completed.campaign_customer_id = cc.id AND completed.result_saved_at IS NOT NULL
       ) THEN cc.id END) AS pendingCalls,
       COUNT(DISTINCT CASE WHEN a.interest_status = 'CALLBACK_REQUIRED' AND a.callback_at >= NOW(6) THEN a.id END) AS callbackCount
     FROM calling_campaign_customers cc
     JOIN calling_campaigns c ON c.id = cc.campaign_id AND c.deleted_at IS NULL
     LEFT JOIN calling_assignments ass ON ass.campaign_customer_id = cc.id AND ass.ended_at IS NULL
     LEFT JOIN users u ON u.id = ass.employee_id AND u.deleted_at IS NULL
     LEFT JOIN calling_attempts a ON a.campaign_customer_id = cc.id AND a.employee_id = u.id AND a.result_saved_at IS NOT NULL${attemptDateJoin}
     WHERE (${scopeTerms.join(' OR ')})${employeeFilter}
     GROUP BY c.id, c.code, c.name, u.id, u.first_name, u.last_name
     ORDER BY c.name, employeeName`,
    [...attemptDateParams, ...scopeParameters, ...employeeParams],
  ) as Array<Record<string, unknown>>;

  const callDetailTerms: string[] = [];
  const callDetailScopeParameters: unknown[] = [];
  for (const campaign of campaigns) {
    const teamIds = teamByCampaign.get(campaign.id);
    if (teamIds === null) {
      callDetailTerms.push('(cc.campaign_id = ?)');
      callDetailScopeParameters.push(campaign.id);
    } else if (teamIds?.length) {
      callDetailTerms.push(`(cc.campaign_id = ? AND u.team_id IN (${teamIds.map(() => '?').join(',')}))`);
      callDetailScopeParameters.push(campaign.id, ...teamIds);
    }
  }
  const customerCallRows = callDetailTerms.length ? await AppDataSource.query(
    `SELECT a.id AS attemptId, a.campaign_customer_id AS campaignCustomerId, a.assignment_id AS assignmentId,
       c.id AS campaignId, c.code AS campaignCode, c.name AS campaignName,
       customer.id AS customerId, customer.full_name AS customerName, customer.mobile AS mobile,
       u.id AS employeeId, CONCAT(u.first_name, ' ', COALESCE(u.last_name, '')) AS employeeName,
       a.call_initiated_at AS callDateTime, a.connection_result AS connectionStatus,
       a.interest_status AS outcome, a.callback_at AS callbackAt, a.remarks_encrypted AS remarksEncrypted
     FROM calling_attempts a
     JOIN calling_campaign_customers cc ON cc.id = a.campaign_customer_id
     JOIN calling_assignments historical_ass ON historical_ass.id = a.assignment_id
       AND historical_ass.campaign_customer_id = cc.id AND historical_ass.employee_id = a.employee_id
     JOIN calling_campaigns c ON c.id = cc.campaign_id AND c.deleted_at IS NULL
     JOIN customers customer ON customer.id = a.customer_id AND customer.deleted_at IS NULL
     JOIN users u ON u.id = a.employee_id
     WHERE a.result_saved_at IS NOT NULL AND (${callDetailTerms.join(' OR ')})${employeeFilter}${attemptDateJoin}
     ORDER BY a.call_initiated_at DESC, customer.full_name, c.name`,
    [...callDetailScopeParameters, ...employeeParams, ...attemptDateParams],
  ) as Array<Record<string, unknown>> : [];
  const customerCalls: CallingCustomerCallRow[] = customerCallRows.map(row => {
    let remarks: string | null = null;
    if (row.remarksEncrypted) {
      try { remarks = decryptField(String(row.remarksEncrypted)); }
      catch { throw new AppError(500, 'Calling report remarks could not be decrypted'); }
    }
    return {
      attemptId: String(row.attemptId), campaignCustomerId: String(row.campaignCustomerId), assignmentId: String(row.assignmentId),
      campaignId: String(row.campaignId), campaignCode: String(row.campaignCode), campaignName: String(row.campaignName),
      customerId: String(row.customerId), customerName: String(row.customerName), mobile: String(row.mobile),
      employeeId: String(row.employeeId), employeeName: String(row.employeeName).trim(), callDateTime: row.callDateTime as Date | string,
      connectionStatus: row.connectionStatus == null ? null : String(row.connectionStatus),
      outcome: row.outcome == null ? null : String(row.outcome), callbackAt: row.callbackAt as Date | string | null, remarks,
    };
  });

  const importedRows = await AppDataSource.getRepository(CallingCampaignCustomer)
    .createQueryBuilder('cc').select('cc.campaignId', 'campaignId').addSelect('COUNT(DISTINCT cc.id)', 'total')
    .where('cc.campaignId IN (:...campaignIds)', { campaignIds }).groupBy('cc.campaignId').getRawMany<{ campaignId: string; total: string }>();
  const totalImportedCustomers = importedRows.reduce((sum, row) => sum + toCount(row.total), 0);

  const employees: CallingDashboardEmployeeRow[] = rows.filter(row => row.employeeId).map(row => {
    const assignedCustomers = toCount(row.assignedCustomers);
    const callsCompleted = toCount(row.callsCompleted);
    const connectedCalls = toCount(row.connectedCalls);
    const interestedCustomers = toCount(row.interestedCustomers);
    const notInterestedCustomers = toCount(row.notInterestedCustomers);
    const pendingCalls = toCount(row.pendingCalls);
    return {
      campaignId: String(row.campaignId), campaignCode: String(row.campaignCode), campaignName: String(row.campaignName),
      employeeId: String(row.employeeId), employeeName: String(row.employeeName).trim(), assignedCustomers,
      callsCompleted, connectedCalls, interestedCustomers, notInterestedCustomers, pendingCalls,
      callbackCount: toCount(row.callbackCount), completionPercent: assignedCustomers ? Math.round(((assignedCustomers - pendingCalls) / assignedCustomers) * 100) : 0,
    };
  });

  const summary = employees.reduce((total, row) => ({
    ...total,
    totalAssignedCustomers: total.totalAssignedCustomers + row.assignedCustomers,
    totalCallsRecorded: total.totalCallsRecorded + row.callsCompleted,
    connectedCalls: total.connectedCalls + row.connectedCalls,
    interestedCustomers: total.interestedCustomers + row.interestedCustomers,
    notInterestedCustomers: total.notInterestedCustomers + row.notInterestedCustomers,
    pendingCalls: total.pendingCalls + row.pendingCalls,
    upcomingCallbacks: total.upcomingCallbacks + row.callbackCount,
  }), { ...emptyReport().summary, totalImportedCustomers });
  return { summary, employees, customerCalls, campaigns: campaigns.map(({ id, code, name }) => ({ id, code, name })) };
}
