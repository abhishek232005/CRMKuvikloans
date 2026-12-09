import { randomUUID } from 'node:crypto';
import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../config/data-source';
import { AuditAction } from '../constants/enums';
import { CALLING_PERMISSION, type CallingPermission } from '../constants/calling-permissions';
import {
  CallingAssignment,
  CallingAttempt,
  CallingCampaign,
  CallingCampaignCustomer,
  CallingCampaignStatus,
  CallingEmployeeProgress,
  CallingWorkflowStatus,
} from '../entities/calling.entities';
import { Role, Team, User, UserRole } from '../entities/access.entities';
import { AuditLog } from '../entities/work-finance.entities';
import { AppError } from '../middleware/error-handler';
import type { AuthenticatedUser } from './auth.service';
import { assertCampaignAccess, authorizedTeamIds } from './calling-access.service';
import { assertAssignableEmployee } from './calling-access.service';
import { assertCallingPermission, CALLING_EMPLOYEE_ROLE_CODES, hasCallingEmployeeRole, hasCallingRole } from './calling-rbac';

const assignmentView = (assignment: CallingAssignment) => ({
  id: assignment.id,
  campaignCustomerId: assignment.campaignCustomerId,
  employeeId: assignment.employeeId,
  assignedById: assignment.assignedById ?? null,
  previousAssignmentId: assignment.previousAssignmentId ?? null,
  reason: assignment.reason ?? null,
  assignedAt: assignment.assignedAt,
});

async function assertEmployeeInCurrentScope(
  manager: EntityManager,
  auth: AuthenticatedUser,
  campaign: CallingCampaign,
  employeeId: string,
) {
  const teamIds = await authorizedTeamIds(auth, campaign);
  if (teamIds && !teamIds.length) throw new AppError(403, 'No employee teams are authorized for this campaign');
  const employee = await manager.getRepository(User).createQueryBuilder('user')
    .innerJoin(UserRole, 'membership', 'membership.user_id = user.id')
    .innerJoin(Role, 'role', 'role.id = membership.role_id AND LOWER(role.code) IN (:...callingEmployeeRoles)', { callingEmployeeRoles: CALLING_EMPLOYEE_ROLE_CODES })
    .where('user.id = :employeeId AND user.status = :active AND user.deleted_at IS NULL', { employeeId, active: 'active' })
    .andWhere(teamIds ? 'user.team_id IN (:...teamIds)' : '1=1', teamIds ? { teamIds } : {})
    .setLock('pessimistic_write')
    .getOne();
  if (!employee) throw new AppError(400, 'Select an active employee in the campaign’s authorized team scope');
  return employee;
}

async function lockCampaignCustomer(manager: EntityManager, campaignId: string, id: string) {
  const row = await manager.getRepository(CallingCampaignCustomer).createQueryBuilder('row')
    .setLock('pessimistic_write')
    .where('row.id = :id AND row.campaign_id = :campaignId', { id, campaignId })
    .getOne();
  if (!row) throw new AppError(404, 'Campaign customer not found');
  if (row.workflowStatus === CallingWorkflowStatus.COMPLETED) throw new AppError(409, 'Completed campaign customers cannot be assigned');
  return row;
}

async function activeAssignment(manager: EntityManager, campaignCustomerId: string) {
  return manager.getRepository(CallingAssignment).createQueryBuilder('assignment')
    .setLock('pessimistic_write')
    .where('assignment.campaign_customer_id = :campaignCustomerId AND assignment.ended_at IS NULL', { campaignCustomerId })
    .getOne();
}

export async function assignCallingCustomers(auth: AuthenticatedUser, input: {
  campaignId: string; campaignCustomerIds: string[]; employeeId: string; reason?: string;
}) {
  assertCallingPermission(auth, CALLING_PERMISSION.ASSIGN);
  const campaign = await assertCampaignAccess(auth, input.campaignId, CALLING_PERMISSION.ASSIGN);
  if ([CallingCampaignStatus.COMPLETED, CallingCampaignStatus.ARCHIVED].includes(campaign.status)) throw new AppError(409, 'Completed or archived campaigns cannot receive assignments');
  await assertAssignableEmployee(auth, campaign, input.employeeId);

  return AppDataSource.transaction(async manager => {
    // Lock the target employee row and campaign-customer rows before checking active state.
    await assertEmployeeInCurrentScope(manager, auth, campaign, input.employeeId);
    const ids = [...input.campaignCustomerIds].sort();
    const rows = await manager.getRepository(CallingCampaignCustomer).createQueryBuilder('row')
      .setLock('pessimistic_write')
      .where('row.campaign_id = :campaignId AND row.id IN (:...ids)', { campaignId: campaign.id, ids })
      .orderBy('row.id', 'ASC')
      .getMany();
    if (rows.length !== ids.length) throw new AppError(404, 'One or more campaign customers were not found in this campaign');

    if (rows.some(row => row.workflowStatus === CallingWorkflowStatus.COMPLETED)) throw new AppError(409, 'Completed campaign customers cannot be assigned');
    const activeAssignments = await manager.getRepository(CallingAssignment).createQueryBuilder('assignment')
      .setLock('pessimistic_write')
      .where('assignment.campaign_customer_id IN (:...ids) AND assignment.ended_at IS NULL', { ids })
      .getMany();
    if (activeAssignments.length) throw new AppError(409, 'One or more campaign customers are already actively assigned; use reassignment');

    const assignments = await manager.getRepository(CallingAssignment).save(rows.map(row => manager.getRepository(CallingAssignment).create({
      campaignCustomerId: row.id,
      employeeId: input.employeeId,
      assignedById: auth.id,
      reason: input.reason?.trim() || null,
    })), { chunk: 100 });
    const auditEntries = assignments.map(assignment => manager.getRepository(AuditLog).create({
      userId: auth.id,
      action: AuditAction.ASSIGN,
      module: 'calling',
      entityType: 'CallingAssignment',
      entityId: assignment.id,
      newValue: { campaignId: campaign.id, campaignCustomerId: assignment.campaignCustomerId, employeeId: input.employeeId },
    }));
    await manager.getRepository(AuditLog).save(auditEntries, { chunk: 100 });
    return assignments.map(assignmentView);
  });
}

export async function reassignCallingCustomer(auth: AuthenticatedUser, assignmentId: string, input: { employeeId: string; reason: string }) {
  assertCallingPermission(auth, CALLING_PERMISSION.REASSIGN);
  const existing = await AppDataSource.getRepository(CallingAssignment).findOneBy({ id: assignmentId });
  if (!existing) throw new AppError(404, 'Calling assignment not found');
  const campaignCustomer = await AppDataSource.getRepository(CallingCampaignCustomer).findOneBy({ id: existing.campaignCustomerId });
  if (!campaignCustomer) throw new AppError(404, 'Campaign customer not found');
  const campaign = await assertCampaignAccess(auth, campaignCustomer.campaignId, CALLING_PERMISSION.REASSIGN);
  if ([CallingCampaignStatus.COMPLETED, CallingCampaignStatus.ARCHIVED].includes(campaign.status)) throw new AppError(409, 'Completed or archived campaigns cannot be reassigned');
  await assertAssignableEmployee(auth, campaign, input.employeeId);

  return AppDataSource.transaction(async manager => {
    await assertEmployeeInCurrentScope(manager, auth, campaign, input.employeeId);
    const row = await lockCampaignCustomer(manager, campaign.id, existing.campaignCustomerId);
    const active = await activeAssignment(manager, row.id);
    if (!active || active.id !== assignmentId) throw new AppError(409, 'Assignment is no longer active; refresh and retry');
    if (active.employeeId === input.employeeId) throw new AppError(409, 'Customer is already assigned to this employee');
    const endedAt = new Date();
    active.endedAt = endedAt;
    active.endedById = auth.id;
    await manager.getRepository(CallingAssignment).save(active);
    const next = await manager.getRepository(CallingAssignment).save({
      campaignCustomerId: row.id,
      employeeId: input.employeeId,
      assignedById: auth.id,
      previousAssignmentId: active.id,
      reason: input.reason.trim(),
    });
    await manager.getRepository(AuditLog).save({
      userId: auth.id,
      action: AuditAction.ASSIGN,
      module: 'calling',
      entityType: 'CallingAssignment',
      entityId: next.id,
      oldValue: { employeeId: active.employeeId, assignmentId: active.id },
      newValue: { campaignId: campaign.id, campaignCustomerId: row.id, employeeId: next.employeeId, previousAssignmentId: active.id },
    });
    return assignmentView(next);
  });
}

export async function listMyCallingQueue(auth: AuthenticatedUser) {
  assertCallingPermission(auth, CALLING_PERMISSION.QUEUE_VIEW);
  if (!hasCallingEmployeeRole(auth)) throw new AppError(403, 'Only an assigned employee can access the calling queue');
  const rows = await AppDataSource.getRepository(CallingAssignment).createQueryBuilder('assignment')
    .innerJoinAndSelect('assignment.campaignCustomer', 'campaignCustomer')
    .innerJoinAndSelect('campaignCustomer.campaign', 'campaign')
    .innerJoinAndSelect('campaignCustomer.customer', 'customer')
    .select([
      'assignment.id', 'assignment.campaignCustomerId', 'assignment.employeeId', 'assignment.assignedAt',
      'campaignCustomer.id', 'campaignCustomer.campaignId', 'campaignCustomer.customerId', 'campaignCustomer.workflowStatus',
      'campaign.id', 'campaign.code', 'campaign.name', 'campaign.status',
      'customer.id', 'customer.fullName', 'customer.mobile', 'customer.preferredLoanType', 'customer.requestedLoanAmount', 'customer.monthlyIncome', 'customer.city',
    ])
    .where('assignment.employee_id = :employeeId AND assignment.ended_at IS NULL', { employeeId: auth.id })
    .andWhere('campaign.status = :active AND campaignCustomer.workflow_status = :pending AND customer.deleted_at IS NULL', {
      active: CallingCampaignStatus.ACTIVE,
      pending: CallingWorkflowStatus.PENDING,
    })
    .andWhere(`NOT EXISTS (
      SELECT 1 FROM calling_attempts scheduled_callback
      WHERE scheduled_callback.campaign_customer_id = campaignCustomer.id
        AND scheduled_callback.employee_id = assignment.employee_id
        AND scheduled_callback.interest_status = 'CALLBACK_REQUIRED'
        AND scheduled_callback.callback_at > NOW(6)
    )`)
    .andWhere(`NOT EXISTS (
      SELECT 1 FROM calling_attempts completed_attempt
      WHERE completed_attempt.campaign_customer_id = campaignCustomer.id
        AND completed_attempt.employee_id = assignment.employee_id
        AND completed_attempt.result_saved_at IS NOT NULL
        AND NOT (completed_attempt.interest_status = 'CALLBACK_REQUIRED' AND completed_attempt.callback_at <= NOW(6))
        AND NOT EXISTS (
          SELECT 1 FROM calling_attempts newer_completed
          WHERE newer_completed.campaign_customer_id = campaignCustomer.id
            AND newer_completed.employee_id = assignment.employee_id
            AND newer_completed.result_saved_at IS NOT NULL
            AND newer_completed.call_initiated_at > completed_attempt.call_initiated_at
        )
    )`)
    .orderBy('assignment.assignedAt', 'ASC')
    .take(500)
    .getMany();
  const pendingAttempts = rows.length
    ? await AppDataSource.getRepository(CallingAttempt).createQueryBuilder('attempt')
      .where('attempt.assignment_id IN (:...assignmentIds)', { assignmentIds: rows.map(row => row.id) })
      .andWhere('attempt.employee_id = :employeeId AND attempt.result_saved_at IS NULL', { employeeId: auth.id })
      .orderBy('attempt.callInitiatedAt', 'ASC')
      .getMany()
    : [];
  const pendingAttemptByAssignment = new Map<string, CallingAttempt>();
  for (const attempt of pendingAttempts) if (!pendingAttemptByAssignment.has(attempt.assignmentId)) pendingAttemptByAssignment.set(attempt.assignmentId, attempt);
  return rows.map(assignment => ({
    assignmentId: assignment.id,
    campaignCustomerId: assignment.campaignCustomerId,
    assignedAt: assignment.assignedAt,
    activeAttempt: pendingAttemptByAssignment.has(assignment.id) ? (() => {
      const attempt = pendingAttemptByAssignment.get(assignment.id)!;
      return { id: attempt.id, assignmentId: attempt.assignmentId, campaignCustomerId: attempt.campaignCustomerId, customerId: attempt.customerId, employeeId: attempt.employeeId, callInitiatedAt: attempt.callInitiatedAt };
    })() : null,
    campaign: { id: assignment.campaignCustomer.campaign.id, code: assignment.campaignCustomer.campaign.code, name: assignment.campaignCustomer.campaign.name },
    customer: {
      id: assignment.campaignCustomer.customer.id,
      fullName: assignment.campaignCustomer.customer.fullName,
      mobile: assignment.campaignCustomer.customer.mobile,
      preferredLoanType: assignment.campaignCustomer.customer.preferredLoanType ?? null,
      requestedLoanAmount: assignment.campaignCustomer.customer.requestedLoanAmount ?? null,
      monthlyIncome: assignment.campaignCustomer.customer.monthlyIncome ?? null,
      city: assignment.campaignCustomer.customer.city ?? null,
    },
  }));
}

export async function listCampaignCallingCustomers(auth: AuthenticatedUser, campaignId: string, page: { offset?: number; limit?: number } = {}) {
  assertCallingPermission(auth, CALLING_PERMISSION.ASSIGN);
  const campaign = await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.ASSIGN);
  const teamIds = await authorizedTeamIds(auth, campaign);
  const query = AppDataSource.getRepository(CallingCampaignCustomer).createQueryBuilder('row')
    .innerJoinAndSelect('row.customer', 'customer')
    .leftJoinAndMapOne('row.activeAssignment', CallingAssignment, 'assignment', 'assignment.campaign_customer_id = row.id AND assignment.ended_at IS NULL')
    .select(['row.id', 'row.workflowStatus', 'row.campaignId', 'row.createdAt', 'customer.id', 'customer.fullName', 'customer.mobile', 'assignment.id', 'assignment.employeeId', 'assignment.assignedAt'])
    .where('row.campaign_id = :campaignId AND customer.deleted_at IS NULL', { campaignId })
    .orderBy('row.createdAt', 'DESC').addOrderBy('row.id', 'DESC')
    // Bound each database response; callers can page through the full campaign.
    .skip(page.offset ?? 0).take(page.limit ?? 1000);
  if (teamIds !== null) {
    if (!teamIds.length) return [];
    query.andWhere('(assignment.id IS NULL OR EXISTS (SELECT 1 FROM users scoped_user WHERE scoped_user.id = assignment.employee_id AND scoped_user.team_id IN (:...teamIds)))', { teamIds });
  }
  const customerRows = await query.getMany();
  const customerIds = customerRows.map(row => row.id);
  const assignmentHistoryByCustomer = new Map<string, Array<{ id: string; employeeId: string; employeeName: string; assignedAt: Date; endedAt: Date | null; reason: string | null }>>();
  if (customerIds.length) {
    const historyQuery = AppDataSource.getRepository(CallingAssignment).createQueryBuilder('assignment')
      .innerJoinAndSelect('assignment.employee', 'employee')
      .select(['assignment.id', 'assignment.campaignCustomerId', 'assignment.employeeId', 'assignment.assignedAt', 'assignment.endedAt', 'assignment.reason', 'employee.id', 'employee.firstName', 'employee.lastName', 'employee.teamId'])
      .where('assignment.campaign_customer_id IN (:...customerIds)', { customerIds })
      .orderBy('assignment.assignedAt', 'DESC');
    if (teamIds !== null) historyQuery.andWhere('employee.team_id IN (:...teamIds)', { teamIds });
    for (const assignment of await historyQuery.getMany()) {
      const history = assignmentHistoryByCustomer.get(assignment.campaignCustomerId) ?? [];
      history.push({
        id: assignment.id,
        employeeId: assignment.employeeId,
        employeeName: `${assignment.employee.firstName} ${assignment.employee.lastName ?? ''}`.trim(),
        assignedAt: assignment.assignedAt,
        endedAt: assignment.endedAt ?? null,
        reason: assignment.reason ?? null,
      });
      assignmentHistoryByCustomer.set(assignment.campaignCustomerId, history);
    }
  }
  return customerRows.map(row => ({
    campaignCustomerId: row.id, workflowStatus: row.workflowStatus,
    customer: { id: row.customer.id, fullName: row.customer.fullName, mobile: row.customer.mobile },
    activeAssignment: (row as CallingCampaignCustomer & { activeAssignment?: CallingAssignment }).activeAssignment
      ? { id: (row as CallingCampaignCustomer & { activeAssignment: CallingAssignment }).activeAssignment.id, employeeId: (row as CallingCampaignCustomer & { activeAssignment: CallingAssignment }).activeAssignment.employeeId }
      : null,
    assignmentHistory: assignmentHistoryByCustomer.get(row.id) ?? [],
  }));
}

export async function listAssignableCallingEmployees(auth: AuthenticatedUser, campaignId: string) {
  assertCallingPermission(auth, CALLING_PERMISSION.ASSIGN);
  const campaign = await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.ASSIGN);
  const teamIds = await authorizedTeamIds(auth, campaign);
  const query = AppDataSource.getRepository(User).createQueryBuilder('user')
    .innerJoin(UserRole, 'membership', 'membership.user_id = user.id')
    .innerJoin(Role, 'role', 'role.id = membership.role_id AND LOWER(role.code) IN (:...callingEmployeeRoles)', { callingEmployeeRoles: CALLING_EMPLOYEE_ROLE_CODES })
    .select(['user.id', 'user.firstName', 'user.lastName', 'user.teamId'])
    .where('user.status = :active AND user.deleted_at IS NULL', { active: 'active' })
    .andWhere('role.status = :activeRole AND role.deleted_at IS NULL', { activeRole: 'active' })
    .distinct(true).orderBy('user.firstName', 'ASC').take(500);
  if (teamIds !== null) {
    if (!teamIds.length) return [];
    query.andWhere('user.team_id IN (:...teamIds)', { teamIds });
  }
  const employees = await query.getMany();
  const employeeTeamIds = [...new Set(employees.flatMap(employee => employee.teamId ? [employee.teamId] : []))];
  const employeeTeams = employeeTeamIds.length
    ? await AppDataSource.getRepository(Team).find({ where: { id: In(employeeTeamIds) }, select: ['id', 'name'] })
    : [];
  const teamNameById = new Map(employeeTeams.map(team => [team.id, team.name]));
  return employees.map(employee => ({
    id: employee.id,
    firstName: employee.firstName,
    lastName: employee.lastName ?? null,
    teamId: employee.teamId ?? null,
    teamName: employee.teamId ? teamNameById.get(employee.teamId) ?? null : null,
  }));
}

async function requireEmployeeCampaign(auth: AuthenticatedUser, campaignId: string, permission: CallingPermission) {
  if (!hasCallingEmployeeRole(auth)) throw new AppError(403, 'Calling progress belongs to the signed-in employee');
  return assertCampaignAccess(auth, campaignId, permission);
}

export async function getMyCallingProgress(auth: AuthenticatedUser, campaignId: string) {
  assertCallingPermission(auth, CALLING_PERMISSION.PROGRESS_MANAGE);
  await requireEmployeeCampaign(auth, campaignId, CALLING_PERMISSION.CAMPAIGNS_VIEW);
  const progress = await AppDataSource.getRepository(CallingEmployeeProgress).findOneBy({ campaignId, employeeId: auth.id });
  return progress ? {
    campaignId,
    employeeId: auth.id,
    pausedAt: progress.pausedAt ?? null,
    lastResumedAt: progress.lastResumedAt ?? null,
    currentCampaignCustomerId: progress.currentCampaignCustomerId ?? null,
  } : { campaignId, employeeId: auth.id, pausedAt: null, lastResumedAt: null, currentCampaignCustomerId: null };
}

export async function setMyCallingProgress(auth: AuthenticatedUser, campaignId: string, paused: boolean) {
  assertCallingPermission(auth, CALLING_PERMISSION.PROGRESS_MANAGE);
  await requireEmployeeCampaign(auth, campaignId, CALLING_PERMISSION.CAMPAIGNS_VIEW);
  const now = new Date();
  await AppDataSource.transaction(async manager => {
    const lockedCampaign = await manager.getRepository(CallingCampaign).createQueryBuilder('campaign')
      .setLock('pessimistic_write').where('campaign.id = :campaignId', { campaignId }).getOne();
    if (!lockedCampaign || lockedCampaign.status !== CallingCampaignStatus.ACTIVE) throw new AppError(409, 'Calling progress can only change in an active campaign');
    if (paused) {
      await manager.query(
        `INSERT INTO calling_employee_progress (id, created_at, updated_at, campaign_id, employee_id, paused_at, last_resumed_at)
         VALUES (?, NOW(6), NOW(6), ?, ?, ?, NULL)
         ON DUPLICATE KEY UPDATE paused_at = VALUES(paused_at), updated_at = NOW(6)`,
        [randomUUID(), campaignId, auth.id, now],
      );
    } else {
      await manager.query(
        `INSERT INTO calling_employee_progress (id, created_at, updated_at, campaign_id, employee_id, paused_at, last_resumed_at)
         VALUES (?, NOW(6), NOW(6), ?, ?, NULL, ?)
         ON DUPLICATE KEY UPDATE paused_at = NULL, last_resumed_at = VALUES(last_resumed_at), updated_at = NOW(6)`,
        [randomUUID(), campaignId, auth.id, now],
      );
    }
    const progress = await manager.getRepository(CallingEmployeeProgress).findOneBy({ campaignId, employeeId: auth.id });
    if (!progress) throw new AppError(500, 'Calling progress could not be saved');
    await manager.getRepository(AuditLog).save({
      userId: auth.id,
      action: AuditAction.STATUS_CHANGE,
      module: 'calling',
      entityType: 'CallingEmployeeProgress',
      entityId: progress.id,
      newValue: { campaignId, paused, changedAt: now },
    });
  });
  return getMyCallingProgress(auth, campaignId);
}
