import { In, IsNull } from 'typeorm';
import { AppDataSource } from '../config/data-source';
import { AuditAction } from '../constants/enums';
import { CALLING_PERMISSION } from '../constants/calling-permissions';
import { CallingAssignment, CallingAttempt, CallingCampaign, CallingCampaignCustomer, CallingCampaignScope, CallingCampaignStatus, CallingCampaignTeam } from '../entities/calling.entities';
import { AuditLog } from '../entities/work-finance.entities';
import { Team } from '../entities/access.entities';
import { AppError } from '../middleware/error-handler';
import type { AuthenticatedUser } from './auth.service';
import { assertCampaignAccess, listVisibleCampaignIds } from './calling-access.service';
import { assertCallingPermission, hasCallingRole, isCallingOrganizationAdmin } from './calling-rbac';

import { campaignInput, campaignUpdateInput, type CampaignInput } from './calling-campaign.validation';
export { campaignInput, campaignUpdateInput } from './calling-campaign.validation';
type CampaignUpdate = Partial<CampaignInput> & { status?: CallingCampaignStatus };

async function assertSelectedTeams(auth: AuthenticatedUser, teamIds: string[], scopeType: CallingCampaignScope) {
  if (isCallingOrganizationAdmin(auth)) {
    const existing = await AppDataSource.getRepository(Team).createQueryBuilder('team').select('team.id', 'id')
      .where('team.id IN (:...teamIds) AND team.deleted_at IS NULL', { teamIds: teamIds.length ? teamIds : ['00000000-0000-0000-0000-000000000000'] })
      .getRawMany<{ id: string }>();
    if (existing.length !== teamIds.length) throw new AppError(400, 'One or more selected teams do not exist');
  }
}

function safeCampaign(campaign: CallingCampaign) {
  return {
    id: campaign.id, code: campaign.code, name: campaign.name, description: campaign.description ?? null,
    loanType: campaign.loanType, startsOn: campaign.startsOn ?? null, endsOn: campaign.endsOn ?? null,
    status: campaign.status, scopeType: campaign.scopeType, createdAt: campaign.createdAt, updatedAt: campaign.updatedAt,
  };
}

async function campaignMetrics(auth: AuthenticatedUser, campaign: CallingCampaign) {
  const query = AppDataSource.getRepository(CallingCampaignCustomer).createQueryBuilder('campaignCustomer')
    .leftJoin(CallingAssignment, 'assignment', 'assignment.campaign_customer_id = campaignCustomer.id AND assignment.ended_at IS NULL')
    .leftJoin(CallingAttempt, 'attempt', 'attempt.campaign_customer_id = campaignCustomer.id AND attempt.result_saved_at IS NOT NULL')
    .select('COUNT(DISTINCT campaignCustomer.id)', 'totalCustomers')
    .addSelect('COUNT(DISTINCT CASE WHEN assignment.id IS NOT NULL THEN campaignCustomer.id END)', 'assignedCustomers')
    .addSelect('COUNT(DISTINCT CASE WHEN attempt.id IS NOT NULL THEN campaignCustomer.id END)', 'calledCustomers')
    .addSelect("COUNT(DISTINCT CASE WHEN attempt.interest_status = 'INTERESTED' THEN campaignCustomer.id END)", 'interestedCustomers')
    .addSelect("COUNT(DISTINCT CASE WHEN campaignCustomer.workflow_status = 'PENDING' AND assignment.id IS NOT NULL THEN campaignCustomer.id END)", 'pendingCustomers')
    .where('campaignCustomer.campaign_id = :campaignId', { campaignId: campaign.id });
  if (hasCallingRole(auth, 'sales_executive')) query.andWhere('assignment.employee_id = :employeeId', { employeeId: auth.id });
  else if (!isCallingOrganizationAdmin(auth)) {
    const teamIds = (await AppDataSource.getRepository(CallingCampaignTeam).createQueryBuilder('campaignTeam')
        .innerJoin(Team, 'team', 'team.id = campaignTeam.team_id AND team.manager_user_id = :managerId AND team.deleted_at IS NULL', { managerId: auth.id })
        .select('campaignTeam.team_id', 'teamId').where('campaignTeam.campaign_id = :campaignId', { campaignId: campaign.id })
        .getRawMany<{ teamId: string }>()).map(team => team.teamId);
    if (teamIds.length) query.andWhere('(assignment.id IS NULL OR EXISTS (SELECT 1 FROM users scopedEmployee WHERE scopedEmployee.id = assignment.employee_id AND scopedEmployee.team_id IN (:...teamIds)))', { teamIds });
    else query.andWhere('1 = 0');
  }
  const row = await query.getRawOne<{ totalCustomers: string; assignedCustomers: string; calledCustomers: string; interestedCustomers: string; pendingCustomers: string }>();
  const totalCustomers = Number(row?.totalCustomers ?? 0);
  const assignedCustomers = Number(row?.assignedCustomers ?? 0);
  return {
    totalCustomers,
    assignedCustomers,
    unassignedCustomers: Math.max(0, totalCustomers - assignedCustomers),
    calledCustomers: Number(row?.calledCustomers ?? 0),
    interestedCustomers: Number(row?.interestedCustomers ?? 0),
    pendingCustomers: Number(row?.pendingCustomers ?? 0),
  };
}

export async function listCallingCampaigns(auth: AuthenticatedUser) {
  const visibleIds = await listVisibleCampaignIds(auth);
  if (visibleIds && !visibleIds.length) return [];
  const repository = AppDataSource.getRepository(CallingCampaign);
  const campaignQuery = repository.createQueryBuilder('campaign').where('campaign.deleted_at IS NULL').orderBy('campaign.createdAt', 'DESC');
  if (visibleIds) campaignQuery.andWhere('campaign.id IN (:...visibleIds)', { visibleIds });
  const campaigns = await campaignQuery.getMany();
  const visible = await Promise.all(campaigns.map(async campaign => {
    try {
      await assertCampaignAccess(auth, campaign.id, CALLING_PERMISSION.CAMPAIGNS_VIEW);
      return { ...safeCampaign(campaign), ...(await campaignMetrics(auth, campaign)) };
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 403) return null;
      throw error;
    }
  }));
  return visible.filter((campaign): campaign is NonNullable<typeof campaign> => campaign !== null);
}

export async function getCallingCampaign(auth: AuthenticatedUser, campaignId: string) {
  const campaign = await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.CAMPAIGNS_VIEW);
  const teams = await AppDataSource.getRepository(CallingCampaignTeam).find({ where: { campaignId }, relations: { team: true }, order: { createdAt: 'ASC' } });
  return { ...safeCampaign(campaign), teams: teams.map(row => ({ id: row.teamId, name: row.team?.name ?? '' })), ...(await campaignMetrics(auth, campaign)) };
}

export async function createCallingCampaign(auth: AuthenticatedUser, input: CampaignInput) {
  assertCallingPermission(auth, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
  const scopeType = input.scopeType ?? CallingCampaignScope.ORGANIZATION;
  const teamIds = input.teamIds ?? [];
  if (!isCallingOrganizationAdmin(auth)) throw new AppError(403, 'Only Master Admin or Super Admin can create campaigns');
  await assertSelectedTeams(auth, teamIds, scopeType);
  const campaignId = await AppDataSource.transaction(async manager => {
    const campaign = await manager.getRepository(CallingCampaign).save(manager.getRepository(CallingCampaign).create({
      code: input.code, name: input.name, description: input.description ?? null, loanType: input.loanType,
      startsOn: input.startsOn ?? null, endsOn: input.endsOn ?? null,
      status: CallingCampaignStatus.DRAFT, scopeType, createdById: auth.id, updatedById: auth.id,
    }));
    if (teamIds.length) await manager.getRepository(CallingCampaignTeam).insert(teamIds.map(teamId => ({ campaignId: campaign.id, teamId, addedById: auth.id })));
    await manager.getRepository(AuditLog).save({ userId: auth.id, action: AuditAction.CREATE, module: 'calling', entityType: 'CallingCampaign', entityId: campaign.id, newValue: { code: campaign.code, scopeType, teamIds } });
    return campaign.id;
  }).catch(error => mapCampaignWriteError(error));
  return getCallingCampaign(auth, campaignId);
}

function mapCampaignWriteError(error: unknown): never {
  const dbError = error as { code?: string; driverError?: { code?: string } };
  if (dbError.code === 'ER_DUP_ENTRY' || dbError.driverError?.code === 'ER_DUP_ENTRY') throw new AppError(409, 'A calling campaign with this code already exists');
  throw error;
}

export async function updateCallingCampaign(auth: AuthenticatedUser, campaignId: string, input: CampaignUpdate) {
  assertCallingPermission(auth, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
  const campaign = await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
  const teamIds = input.teamIds;
  const nextScope = input.scopeType ?? campaign.scopeType;
  if (teamIds) await assertSelectedTeams(auth, teamIds, nextScope);
  const previous = { status: campaign.status, scopeType: campaign.scopeType, teamIds: (await AppDataSource.getRepository(CallingCampaignTeam).find({ where: { campaignId }, select: ['teamId'] })).map(row => row.teamId) };
  try {
    await AppDataSource.transaction(async manager => {
      const current = await manager.getRepository(CallingCampaign).createQueryBuilder('campaign').setLock('pessimistic_write').where('campaign.id = :campaignId', { campaignId }).getOne();
      if (!current) throw new AppError(404, 'Calling campaign not found');
      Object.assign(current, {
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.loanType !== undefined ? { loanType: input.loanType } : {}),
        ...(input.startsOn !== undefined ? { startsOn: input.startsOn } : {}),
        ...(input.endsOn !== undefined ? { endsOn: input.endsOn } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        scopeType: nextScope,
        updatedById: auth.id,
      });
      await manager.getRepository(CallingCampaign).save(current);
      if (teamIds) {
        await manager.getRepository(CallingCampaignTeam).delete({ campaignId });
        if (teamIds.length) await manager.getRepository(CallingCampaignTeam).insert(teamIds.map(teamId => ({ campaignId, teamId, addedById: auth.id })));
      }
      await manager.getRepository(AuditLog).save({ userId: auth.id, action: input.status ? AuditAction.STATUS_CHANGE : AuditAction.UPDATE, module: 'calling', entityType: 'CallingCampaign', entityId: campaignId, oldValue: previous, newValue: { status: current.status, scopeType: nextScope, teamIds: teamIds ?? previous.teamIds } });
    });
  } catch (error) {
    mapCampaignWriteError(error);
  }
  return getCallingCampaign(auth, campaignId);
}


