import { AppDataSource } from '../config/data-source';
import { IsNull } from 'typeorm';
import { CALLING_PERMISSION, type CallingPermission } from '../constants/calling-permissions';
import { CallingAssignment, CallingCampaign, CallingCampaignCustomer, CallingCampaignScope, CallingCampaignTeam } from '../entities/calling.entities';
import { Role, User, UserRole, Team } from '../entities/access.entities';
import type { AuthenticatedUser } from './auth.service';
import { AppError } from '../middleware/error-handler';
import { assertCallingPermission, CALLING_EMPLOYEE_ROLE_CODES, hasCallingOperationalManagerRole, hasCallingRole, isCallingOrganizationAdmin } from './calling-rbac';
import { campaignTeamsWithinScope } from './calling-team-scope';

async function assertAsmCampaignTeamScope(auth: AuthenticatedUser, campaignId: string): Promise<string[]> {
  const [mapped, managed] = await Promise.all([
    AppDataSource.getRepository(CallingCampaignTeam).find({ where: { campaignId }, select: ['teamId'] }),
    AppDataSource.getRepository(Team).createQueryBuilder('team')
      .select('team.id', 'teamId')
      .where('team.manager_user_id = :managerId AND team.deleted_at IS NULL', { managerId: auth.id })
      .getRawMany<{ teamId: string }>(),
  ]);
  const mappedTeamIds = [...new Set(mapped.map(row => row.teamId))];
  const managedTeamIds = managed.map(row => row.teamId);
  if (!campaignTeamsWithinScope(mappedTeamIds, managedTeamIds)) {
    throw new AppError(403, 'Campaign includes teams outside your managed team scope');
  }
  return mappedTeamIds;
}

export async function listVisibleCampaignIds(auth: AuthenticatedUser): Promise<string[] | null> {
  assertCallingPermission(auth, CALLING_PERMISSION.CAMPAIGNS_VIEW);
  if (isCallingOrganizationAdmin(auth)) return null;
  if (hasCallingRole(auth, 'area_sales_manager')) {
    const rows = await AppDataSource.getRepository(CallingCampaignTeam).createQueryBuilder('campaignTeam')
      .innerJoin(Team, 'team', 'team.id = campaignTeam.team_id AND team.deleted_at IS NULL AND team.manager_user_id = :managerId', { managerId: auth.id })
      .select('campaignTeam.campaign_id', 'campaignId').distinct(true).getRawMany<{ campaignId: string }>();
    const candidateIds = [...new Set(rows.map(row => row.campaignId))];
    const scopedIds: string[] = [];
    for (const campaignId of candidateIds) {
      try { await assertAsmCampaignTeamScope(auth, campaignId); scopedIds.push(campaignId); }
      catch (error) { if (!(error instanceof AppError) || error.statusCode !== 403) throw error; }
    }
    return scopedIds;
  }
  if (hasCallingOperationalManagerRole(auth)) {
    const manager = await AppDataSource.getRepository(User).findOne({ where: { id: auth.id }, select: ['id', 'teamId'] });
    if (!manager?.teamId) return [];
    const rows = await AppDataSource.getRepository(CallingCampaign).createQueryBuilder('campaign')
      .leftJoin(CallingCampaignTeam, 'campaignTeam', 'campaignTeam.campaign_id = campaign.id')
      .select('campaign.id', 'campaignId')
      .where('campaign.deleted_at IS NULL')
      .andWhere('(campaign.scope_type = :organizationScope OR campaignTeam.team_id = :teamId)', { organizationScope: 'ORGANIZATION', teamId: manager.teamId })
      .distinct(true).getRawMany<{ campaignId: string }>();
    return rows.map(row => row.campaignId);
  }
  if (hasCallingRole(auth, 'sales_executive')) {
    const rows = await AppDataSource.getRepository(CallingAssignment).createQueryBuilder('assignment')
      .innerJoin(CallingCampaignCustomer, 'campaignCustomer', 'campaignCustomer.id = assignment.campaign_customer_id')
      .select('campaignCustomer.campaign_id', 'campaignId').where('assignment.employee_id = :employeeId AND assignment.ended_at IS NULL', { employeeId: auth.id })
      .distinct(true).getRawMany<{ campaignId: string }>();
    return rows.map(row => row.campaignId);
  }
  return [];
}

export async function listCallingManageableTeams(auth: AuthenticatedUser) {
  assertCallingPermission(auth, CALLING_PERMISSION.CAMPAIGNS_MANAGE);
  const query = AppDataSource.getRepository(Team).createQueryBuilder('team')
    .select(['team.id', 'team.name', 'team.branchId'])
    .where('team.deleted_at IS NULL')
    .orderBy('team.name', 'ASC');
  if (isCallingOrganizationAdmin(auth)) return query.getMany();
  throw new AppError(403, 'Only Master Admin and Super Admin can view campaign management teams');
}

export async function assertCampaignAccess(auth: AuthenticatedUser, campaignId: string, permission: CallingPermission): Promise<CallingCampaign> {
  assertCallingPermission(auth, permission);
  const campaign = await AppDataSource.getRepository(CallingCampaign).findOneBy({ id: campaignId });
  if (!campaign) throw new AppError(404, 'Calling campaign not found');
  if (isCallingOrganizationAdmin(auth)) return campaign;

  if (hasCallingRole(auth, 'area_sales_manager')) {
    await assertAsmCampaignTeamScope(auth, campaignId);
    return campaign;
  }
  if (hasCallingOperationalManagerRole(auth)) {
    const manager = await AppDataSource.getRepository(User).findOne({ where: { id: auth.id }, select: ['id', 'teamId'] });
    if (!manager?.teamId) throw new AppError(403, 'No team is configured for this calling manager');
    const teamMapped = await AppDataSource.getRepository(CallingCampaignTeam).existsBy({ campaignId, teamId: manager.teamId });
    if (campaign.scopeType !== CallingCampaignScope.ORGANIZATION && !teamMapped) throw new AppError(403, 'This campaign is outside your authorized team scope');
    return campaign;
  }
  if (hasCallingRole(auth, 'sales_executive')) {
    const assigned = await AppDataSource.getRepository(CallingAssignment).createQueryBuilder('assignment')
      .innerJoin(CallingCampaignCustomer, 'campaignCustomer', 'campaignCustomer.id = assignment.campaign_customer_id')
      .where('assignment.employee_id = :employeeId AND assignment.ended_at IS NULL AND campaignCustomer.campaign_id = :campaignId', { employeeId: auth.id, campaignId })
      .getExists();
    if (!assigned) throw new AppError(403, 'This campaign has no customers assigned to you');
    return campaign;
  }
  throw new AppError(403, 'This role is not authorized for calling campaigns');
}

/** Returns the team boundary for assign/reassign. null means an organization-wide campaign for either full-access admin. */
export async function authorizedTeamIds(auth: AuthenticatedUser, campaign: CallingCampaign): Promise<string[] | null> {
  if (isCallingOrganizationAdmin(auth)) {
    if (campaign.scopeType === CallingCampaignScope.ORGANIZATION) return null;
    return (await AppDataSource.getRepository(CallingCampaignTeam).find({ where: { campaignId: campaign.id }, select: ['teamId'] })).map(row => row.teamId);
  }
  if (hasCallingRole(auth, 'area_sales_manager')) {
    return assertAsmCampaignTeamScope(auth, campaign.id);
  }
  if (hasCallingOperationalManagerRole(auth)) {
    await assertCampaignAccess(auth, campaign.id, CALLING_PERMISSION.CAMPAIGNS_VIEW);
    const manager = await AppDataSource.getRepository(User).findOne({ where: { id: auth.id }, select: ['id', 'teamId'] });
    return manager?.teamId ? [manager.teamId] : [];
  }
  throw new AppError(403, 'This role cannot assign campaign customers');
}

export async function assertCampaignCustomerAccess(auth: AuthenticatedUser, campaignCustomerId: string, permission: CallingPermission): Promise<CallingCampaignCustomer> {
  const row = await AppDataSource.getRepository(CallingCampaignCustomer).findOne({ where: { id: campaignCustomerId } });
  if (!row) throw new AppError(404, 'Campaign customer not found');
  const campaign = await assertCampaignAccess(auth, row.campaignId, permission);

  if (hasCallingRole(auth, 'sales_executive')) {
    const assignment = await AppDataSource.getRepository(CallingAssignment).findOneBy({ campaignCustomerId, employeeId: auth.id, endedAt: IsNull() });
    if (!assignment) throw new AppError(403, 'This customer is not currently assigned to you');
    return row;
  }
  if (hasCallingRole(auth, 'area_sales_manager')) {
    const teamIds = await authorizedTeamIds(auth, campaign);
    if (!teamIds?.length) throw new AppError(403, 'No teams are authorized for this campaign');
    const activeAssignments = await AppDataSource.getRepository(CallingAssignment).createQueryBuilder('assignment')
      .innerJoin(User, 'employee', 'employee.id = assignment.employee_id AND employee.deleted_at IS NULL')
      .where('assignment.campaign_customer_id = :campaignCustomerId AND assignment.ended_at IS NULL AND employee.team_id IN (:...teamIds)', { campaignCustomerId, teamIds })
      .getExists();
    if (!activeAssignments) throw new AppError(403, 'This customer is outside your authorized team scope');
    return row;
  }
  if (hasCallingOperationalManagerRole(auth)) {
    const teamIds = await authorizedTeamIds(auth, campaign);
    if (!teamIds?.length) throw new AppError(403, 'No team is configured for this calling manager');
    const visible = await AppDataSource.getRepository(CallingAssignment).createQueryBuilder('assignment')
      .innerJoin(User, 'employee', 'employee.id = assignment.employee_id AND employee.deleted_at IS NULL')
      .where('assignment.campaign_customer_id = :campaignCustomerId AND assignment.ended_at IS NULL AND employee.team_id IN (:...teamIds)', { campaignCustomerId, teamIds })
      .getExists();
    if (!visible) throw new AppError(403, 'This customer is outside your authorized team scope');
    return row;
  }
  return row;
}

export async function assertAssignableEmployee(auth: AuthenticatedUser, campaign: CallingCampaign, employeeId: string): Promise<User> {
  const teamIds = await authorizedTeamIds(auth, campaign);
  if (teamIds && !teamIds.length) throw new AppError(403, 'No employee teams are authorized for this campaign');
  const employee = await AppDataSource.getRepository(User).createQueryBuilder('user')
    .innerJoin(UserRole, 'membership', 'membership.user_id = user.id')
    .innerJoin(Role, 'role', 'role.id = membership.role_id AND LOWER(role.code) IN (:...callingEmployeeRoles)', { callingEmployeeRoles: CALLING_EMPLOYEE_ROLE_CODES })
    .where('user.id = :employeeId AND user.status = :active AND user.deleted_at IS NULL', { employeeId, active: 'active' })
    .andWhere(teamIds ? 'user.team_id IN (:...teamIds)' : '1=1', teamIds ? { teamIds } : {})
    .getOne();
  if (!employee) throw new AppError(400, 'Select an active employee in the campaign’s authorized team scope');
  return employee;
}

export function isCallingMasterAdmin(auth: AuthenticatedUser): boolean {
  return isCallingOrganizationAdmin(auth);
}


