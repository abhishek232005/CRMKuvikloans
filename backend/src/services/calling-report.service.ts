import { AppDataSource } from '../config/data-source';
import { CALLING_PERMISSION } from '../constants/calling-permissions';
import { In, IsNull } from 'typeorm';
import { CallingCampaign } from '../entities/calling.entities';
import type { AuthenticatedUser } from './auth.service';
import { assertCampaignAccess, authorizedTeamIds, listVisibleCampaignIds } from './calling-access.service';
import { assertCallingPermission } from './calling-rbac';
import { AppError } from '../middleware/error-handler';

export type CallingPerformanceRow = { campaignCode: string; campaignName: string; employeeId: string; employeeName: string; teamId: string | null; attempts: number; connected: number; interested: number; callbacks: number };

export async function getCallingPerformance(auth: AuthenticatedUser): Promise<CallingPerformanceRow[]> {
  assertCallingPermission(auth, CALLING_PERMISSION.REPORTS_VIEW);
  const visible = await listVisibleCampaignIds(auth);
  if (visible && !visible.length) return [];
  const campaigns = visible === null
    ? await AppDataSource.getRepository(CallingCampaign).find({ where: { deletedAt: IsNull() } })
    : await AppDataSource.getRepository(CallingCampaign).findBy({ id: In(visible as string[]) });
  const teamByCampaign = new Map<string, string[] | null>();
  for (const campaign of campaigns) {
    await assertCampaignAccess(auth, campaign.id, CALLING_PERMISSION.REPORTS_VIEW);
    const teams = await authorizedTeamIds(auth, campaign);
    teamByCampaign.set(campaign.id, teams);
  }
  const campaignIds = campaigns.map(c => c.id);
  if (!campaignIds.length) return [];
  const terms: string[] = [];
  const parameters: unknown[] = [];
  for (const [campaignId, teamIds] of teamByCampaign) {
    if (teamIds === null) { terms.push('(cc.campaign_id = ?)'); parameters.push(campaignId); }
    else if (teamIds.length) { terms.push(`(cc.campaign_id = ? AND u.team_id IN (${teamIds.map(() => '?').join(',')}))`); parameters.push(campaignId, ...teamIds); }
  }
  if (!terms.length) return [];
  const rows = await AppDataSource.query(
    `SELECT c.code AS campaignCode, c.name AS campaignName, u.id AS employeeId,
      CONCAT(u.first_name, ' ', u.last_name) AS employeeName, u.team_id AS teamId,
      COUNT(DISTINCT a.id) AS attempts,
      COUNT(DISTINCT CASE WHEN a.connection_result = 'CONNECTED' THEN a.id END) AS connected,
      COUNT(DISTINCT CASE WHEN a.interest_status IN ('INTERESTED','QUALIFIED') THEN a.id END) AS interested,
      COUNT(DISTINCT CASE WHEN a.interest_status = 'CALLBACK_REQUIRED' AND a.callback_at >= NOW(6) THEN a.id END) AS callbacks
     FROM calling_campaign_customers cc
     JOIN calling_campaigns c ON c.id = cc.campaign_id AND c.deleted_at IS NULL
     JOIN calling_assignments ass ON ass.campaign_customer_id = cc.id
     JOIN users u ON u.id = ass.employee_id AND u.deleted_at IS NULL
     LEFT JOIN calling_attempts a ON a.campaign_customer_id = cc.id AND a.employee_id = u.id AND a.result_saved_at IS NOT NULL
     WHERE ${terms.join(' OR ')}
     GROUP BY c.id, c.code, c.name, u.id, u.first_name, u.last_name, u.team_id
     ORDER BY c.name, employeeName`, parameters,
  ) as Array<Record<string, unknown>>;
  return rows.map(row => ({
    campaignCode: String(row.campaignCode), campaignName: String(row.campaignName), employeeId: String(row.employeeId), employeeName: String(row.employeeName).trim(),
    teamId: row.teamId ? String(row.teamId) : null, attempts: Number(row.attempts) || 0, connected: Number(row.connected) || 0,
    interested: Number(row.interested) || 0, callbacks: Number(row.callbacks) || 0,
  }));
}

export async function exportCallingPerformance(auth: AuthenticatedUser) {
  assertCallingPermission(auth, CALLING_PERMISSION.REPORTS_EXPORT);
  const rows = await getCallingPerformance(auth);
  if (rows.length > 10000) throw new AppError(413, 'Performance report exceeds the export limit');
  return rows;
}
