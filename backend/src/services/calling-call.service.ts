import { AppDataSource } from '../config/data-source';
import { AuditAction } from '../constants/enums';
import { CALLING_PERMISSION } from '../constants/calling-permissions';
import {
  CallingAttempt,
  CallingAssignment,
  CallingCampaign,
  CallingCampaignCustomer,
  CallingCampaignStatus,
  CallingConnectionResult,
  CallingEmployeeProgress,
  CallingInterestStatus,
} from '../entities/calling.entities';
import { User } from '../entities/access.entities';
import { AuditLog } from '../entities/work-finance.entities';
import { AppError } from '../middleware/error-handler';
import { decryptField, encryptField } from '../utils/field-crypto';
import type { AuthenticatedUser } from './auth.service';
import { assertCampaignAccess, authorizedTeamIds, listVisibleCampaignIds } from './calling-access.service';
import { assertCallingPermission, hasCallingRole, isCallingOrganizationAdmin } from './calling-rbac';
import { classifyCallingCallback, type CallingCallbackFilter } from './calling-callback-state';

type CallResultInput = {
  connectionResult: CallingConnectionResult;
  interestStatus: CallingInterestStatus;
  callbackAt?: Date;
  remarks?: string;
};

function safeAttempt(attempt: CallingAttempt, customer?: { id: string; fullName: string; mobile: string }, employee?: { id: string; firstName: string; lastName?: string | null }) {
  let remarks: string | null = null;
  if (attempt.remarksEncrypted) {
    try { remarks = decryptField(attempt.remarksEncrypted); }
    catch { throw new AppError(500, 'Call remarks could not be decrypted'); }
  }
  return {
    id: attempt.id,
    campaignCustomerId: attempt.campaignCustomerId,
    assignmentId: attempt.assignmentId,
    customerId: attempt.customerId,
    employeeId: attempt.employeeId,
    callInitiatedAt: attempt.callInitiatedAt,
    resultSavedAt: attempt.resultSavedAt ?? null,
    connectionResult: attempt.connectionResult ?? null,
    interestStatus: attempt.interestStatus ?? null,
    callbackAt: attempt.callbackAt ?? null,
    remarks,
    ...(customer ? { customer: { id: customer.id, fullName: customer.fullName, mobile: customer.mobile } } : {}),
    ...(employee ? { employee: { id: employee.id, firstName: employee.firstName, lastName: employee.lastName ?? null } } : {}),
  };
}

async function attemptRelationsQuery() {
  return AppDataSource.getRepository(CallingAttempt).createQueryBuilder('attempt')
    .innerJoinAndSelect('attempt.customer', 'customer')
    .innerJoinAndSelect('attempt.employee', 'employee')
    .innerJoinAndSelect('attempt.campaignCustomer', 'campaignCustomer')
    .innerJoinAndSelect('campaignCustomer.campaign', 'campaign')
    .select([
      'attempt.id', 'attempt.campaignCustomerId', 'attempt.assignmentId', 'attempt.customerId', 'attempt.employeeId',
      'attempt.callInitiatedAt', 'attempt.resultSavedAt', 'attempt.connectionResult', 'attempt.interestStatus', 'attempt.callbackAt',
      'customer.id', 'customer.fullName', 'customer.mobile',
      'employee.id', 'employee.firstName', 'employee.lastName', 'employee.teamId',
      'campaignCustomer.id', 'campaignCustomer.campaignId', 'campaign.id',
      'campaign.code', 'campaign.name',
    ])
    .addSelect('attempt.remarksEncrypted');
}

async function callingCustomerForCampaignCustomer(campaignCustomerId: string) {
  return AppDataSource.getRepository(CallingCampaignCustomer).createQueryBuilder('row')
    .innerJoin('row.customer', 'customer')
    .select('customer.id', 'id')
    .addSelect('customer.fullName', 'fullName')
    .addSelect('customer.mobile', 'mobile')
    .where('row.id = :campaignCustomerId', { campaignCustomerId })
    .getRawOne<{ id: string; fullName: string; mobile: string }>();
}

export async function startCallingAttempt(auth: AuthenticatedUser, input: { assignmentId: string; submissionKey: string }) {
  assertCallingPermission(auth, CALLING_PERMISSION.ATTEMPTS_CREATE);
  if (!hasCallingRole(auth, 'sales_executive')) throw new AppError(403, 'Only the assigned employee can start a call');
  const existing = await AppDataSource.getRepository(CallingAttempt).findOneBy({ submissionKey: input.submissionKey });
  if (existing) {
    if (existing.employeeId !== auth.id || existing.assignmentId !== input.assignmentId) throw new AppError(409, 'This call submission key was already used');
    const campaignCustomer = await AppDataSource.getRepository(CallingCampaignCustomer).findOneBy({ id: existing.campaignCustomerId });
    const campaign = campaignCustomer ? await AppDataSource.getRepository(CallingCampaign).findOneBy({ id: campaignCustomer.campaignId }) : null;
    const customer = await callingCustomerForCampaignCustomer(existing.campaignCustomerId);
    if (!campaign || campaign.status !== CallingCampaignStatus.ACTIVE || !customer) throw new AppError(409, 'Call queue item is no longer active');
    return { ...safeAttempt(existing, customer), alreadyStarted: true };
  }

  const assignment = await AppDataSource.getRepository(CallingAssignment).createQueryBuilder('assignment')
    .where('assignment.id = :assignmentId AND assignment.employee_id = :employeeId AND assignment.ended_at IS NULL', { assignmentId: input.assignmentId, employeeId: auth.id })
    .getOne();
  if (!assignment) throw new AppError(404, 'Active assignment not found');
  const customerRow = await AppDataSource.getRepository(CallingCampaignCustomer).findOneBy({ id: assignment.campaignCustomerId });
  if (!customerRow) throw new AppError(404, 'Campaign customer not found');
  const campaign = await assertCampaignAccess(auth, customerRow.campaignId, CALLING_PERMISSION.ATTEMPTS_CREATE);
  if (campaign.status !== CallingCampaignStatus.ACTIVE) throw new AppError(409, 'Calls can only start in an active campaign');

  try {
    const attempt = await AppDataSource.transaction(async manager => {
      const lockedCampaign = await manager.getRepository(CallingCampaign).createQueryBuilder('campaign')
        .setLock('pessimistic_write').where('campaign.id = :campaignId', { campaignId: campaign.id }).getOne();
      if (!lockedCampaign || lockedCampaign.status !== CallingCampaignStatus.ACTIVE) throw new AppError(409, 'Calls can only start in an active campaign');
      const lockedCustomer = await manager.getRepository(CallingCampaignCustomer).createQueryBuilder('row')
        .setLock('pessimistic_write').where('row.id = :id AND row.campaign_id = :campaignId', { id: assignment.campaignCustomerId, campaignId: campaign.id }).getOne();
      if (!lockedCustomer || lockedCustomer.workflowStatus !== 'PENDING') throw new AppError(409, 'Customer is no longer in the active call queue');
      const activeAssignment = await manager.getRepository(CallingAssignment).createQueryBuilder('current')
        .setLock('pessimistic_write').where('current.id = :id AND current.employee_id = :employeeId AND current.ended_at IS NULL', { id: assignment.id, employeeId: auth.id }).getOne();
      if (!activeAssignment) throw new AppError(409, 'Assignment changed; refresh your queue');
      const progress = await manager.getRepository(CallingEmployeeProgress).createQueryBuilder('progress')
        .setLock('pessimistic_write').where('progress.campaign_id = :campaignId AND progress.employee_id = :employeeId', { campaignId: campaign.id, employeeId: auth.id }).getOne();
      if (progress?.pausedAt) throw new AppError(409, 'Resume calling before starting another call');
      const pendingAttempt = await manager.getRepository(CallingAttempt).createQueryBuilder('attempt')
        .where('attempt.assignment_id = :assignmentId AND attempt.employee_id = :employeeId AND attempt.result_saved_at IS NULL', { assignmentId: activeAssignment.id, employeeId: auth.id })
        .orderBy('attempt.callInitiatedAt', 'ASC').getOne();
      if (pendingAttempt) return { attempt: pendingAttempt, alreadyStarted: true };
      const newAttempt = await manager.getRepository(CallingAttempt).save({
        campaignCustomerId: lockedCustomer.id,
        assignmentId: activeAssignment.id,
        customerId: lockedCustomer.customerId,
        employeeId: auth.id,
        submissionKey: input.submissionKey,
        callInitiatedAt: new Date(),
      });
      await manager.getRepository(AuditLog).save({
        userId: auth.id,
        action: AuditAction.CREATE,
        module: 'calling',
        entityType: 'CallingAttempt',
        entityId: newAttempt.id,
        newValue: { campaignId: campaign.id, campaignCustomerId: lockedCustomer.id, assignmentId: activeAssignment.id, employeeId: auth.id },
      });
      return { attempt: newAttempt, alreadyStarted: false };
    });
    const customer = await callingCustomerForCampaignCustomer(attempt.attempt.campaignCustomerId);
    if (!customer) throw new AppError(500, 'Calling customer could not be loaded');
    return { ...safeAttempt(attempt.attempt, customer), alreadyStarted: attempt.alreadyStarted };
  } catch (error) {
    const dbError = error as { code?: string; driverError?: { code?: string } };
    if (dbError.code !== 'ER_DUP_ENTRY' && dbError.driverError?.code !== 'ER_DUP_ENTRY') throw error;
    const retry = await AppDataSource.getRepository(CallingAttempt).findOneBy({ submissionKey: input.submissionKey });
    if (!retry || retry.employeeId !== auth.id || retry.assignmentId !== input.assignmentId) throw new AppError(409, 'This call submission key was already used');
    const customer = await callingCustomerForCampaignCustomer(retry.campaignCustomerId);
    if (!customer) throw new AppError(500, 'Calling customer could not be loaded');
    return { ...safeAttempt(retry, customer), alreadyStarted: true };
  }
}

export async function saveCallingAttemptResult(auth: AuthenticatedUser, attemptId: string, input: CallResultInput) {
  assertCallingPermission(auth, CALLING_PERMISSION.ATTEMPTS_CREATE);
  if (!hasCallingRole(auth, 'sales_executive')) throw new AppError(403, 'Only the employee who started the call may submit its outcome');
  if (input.interestStatus === CallingInterestStatus.CALLBACK_REQUIRED) {
    if (!input.callbackAt || input.callbackAt <= new Date()) throw new AppError(400, 'Choose a future callback time');
  } else if (input.callbackAt) throw new AppError(400, 'Callback time is only valid for CALLBACK_REQUIRED outcomes');

  return AppDataSource.transaction(async manager => {
    const attempt = await manager.getRepository(CallingAttempt).createQueryBuilder('attempt')
      .setLock('pessimistic_write').where('attempt.id = :attemptId', { attemptId }).getOne();
    if (!attempt) throw new AppError(404, 'Call attempt not found');
    if (attempt.employeeId !== auth.id) throw new AppError(403, 'Only the employee who started this call can submit its outcome');
    if (attempt.resultSavedAt || attempt.connectionResult || attempt.interestStatus) throw new AppError(409, 'Call outcome is immutable once saved');
    const encryptedRemarks = input.remarks?.trim() ? encryptField(input.remarks.trim()) : null;
    const savedAt = new Date();
    attempt.connectionResult = input.connectionResult;
    attempt.interestStatus = input.interestStatus;
    attempt.callbackAt = input.callbackAt ?? null;
    attempt.remarksEncrypted = encryptedRemarks;
    attempt.resultSavedAt = savedAt;
    await manager.getRepository(CallingAttempt).save(attempt);
    await manager.getRepository(AuditLog).save({
      userId: auth.id,
      action: AuditAction.UPDATE,
      module: 'calling',
      entityType: 'CallingAttempt',
      entityId: attempt.id,
      newValue: { connectionResult: input.connectionResult, interestStatus: input.interestStatus, callbackAt: input.callbackAt ?? null, resultSavedAt: savedAt },
    });
    return safeAttempt(attempt);
  });
}

async function canSeeManagerAttempt(auth: AuthenticatedUser, campaignId: string, employeeId: string) {
  const campaign = await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.HISTORY_VIEW);
  const teamIds = await authorizedTeamIds(auth, campaign);
  if (teamIds === null) return true;
  if (!teamIds.length) return false;
  const employee = await AppDataSource.getRepository(User).findOne({ where: { id: employeeId }, select: ['id', 'teamId'] });
  return Boolean(employee?.teamId && teamIds.includes(employee.teamId));
}

async function attemptsForCustomer(auth: AuthenticatedUser, campaignCustomerId: string) {
  assertCallingPermission(auth, CALLING_PERMISSION.HISTORY_VIEW);
  const customerRow = await AppDataSource.getRepository(CallingCampaignCustomer).findOneBy({ id: campaignCustomerId });
  if (!customerRow) throw new AppError(404, 'Campaign customer not found');
  const query = await attemptRelationsQuery();
  query.where('attempt.campaign_customer_id = :campaignCustomerId', { campaignCustomerId })
    .orderBy('attempt.callInitiatedAt', 'DESC').take(100);
  if (hasCallingRole(auth, 'sales_executive')) query.andWhere('attempt.employee_id = :employeeId', { employeeId: auth.id });
  const rows = await query.getMany();
  const visible = [];
  for (const attempt of rows) {
    if (hasCallingRole(auth, 'sales_executive')) visible.push(attempt);
    else if (await canSeeManagerAttempt(auth, customerRow.campaignId, attempt.employeeId)) visible.push(attempt);
  }
  return visible.map(attempt => ({ ...safeAttempt(attempt, attempt.customer, attempt.employee), campaign: { id: attempt.campaignCustomer.campaign.id, code: attempt.campaignCustomer.campaign.code, name: attempt.campaignCustomer.campaign.name } }));
}

export async function getCallingAttemptHistory(auth: AuthenticatedUser, campaignCustomerId: string) {
  return attemptsForCustomer(auth, campaignCustomerId);
}

export async function listCallingCallbacks(auth: AuthenticatedUser, filter: CallingCallbackFilter = 'all') {
  assertCallingPermission(auth, CALLING_PERMISSION.CALLBACKS_MANAGE);
  const query = await attemptRelationsQuery();
  const completedFollowup = `EXISTS (
    SELECT 1 FROM calling_attempts callback_followup
    WHERE callback_followup.campaign_customer_id = attempt.campaign_customer_id
      AND callback_followup.employee_id = attempt.employee_id
      AND callback_followup.call_initiated_at >= attempt.callback_at
      AND callback_followup.result_saved_at IS NOT NULL
      AND callback_followup.id <> attempt.id
  )`;
  query.where('attempt.callback_at IS NOT NULL AND attempt.interest_status = :callbackStatus', { callbackStatus: CallingInterestStatus.CALLBACK_REQUIRED });
  if (filter === 'upcoming') query.andWhere(`attempt.callback_at > NOW(6) AND NOT ${completedFollowup}`);
  if (filter === 'overdue') query.andWhere(`attempt.callback_at <= NOW(6) AND NOT ${completedFollowup}`);
  if (filter === 'completed') query.andWhere(completedFollowup);
  query.orderBy('attempt.callbackAt', filter === 'completed' ? 'DESC' : 'ASC').take(500);
  if (hasCallingRole(auth, 'sales_executive')) query.andWhere('attempt.employee_id = :employeeId', { employeeId: auth.id });
  else if (!isCallingOrganizationAdmin(auth)) {
    const visibleIds = await listVisibleCampaignIds(auth);
    if (!visibleIds?.length) return [];
    query.andWhere('campaignCustomer.campaign_id IN (:...visibleIds)', { visibleIds });
  }
  const attempts = await query.getMany();
  const visible = [];
  for (const attempt of attempts) {
    if (hasCallingRole(auth, 'sales_executive')) visible.push(attempt);
    else if (await canSeeManagerAttempt(auth, attempt.campaignCustomer.campaignId, attempt.employeeId)) visible.push(attempt);
  }
  if (!visible.length) return [];
  const visibleIds = visible.map(attempt => attempt.id);
  const followups = await AppDataSource.query(
    `SELECT scheduled.id AS scheduledId, followup.id AS followupId, followup.call_initiated_at AS callInitiatedAt,
      followup.result_saved_at AS resultSavedAt, followup.connection_result AS connectionResult, followup.interest_status AS interestStatus
     FROM calling_attempts scheduled
     INNER JOIN calling_attempts followup ON followup.campaign_customer_id = scheduled.campaign_customer_id
      AND followup.employee_id = scheduled.employee_id AND followup.call_initiated_at >= scheduled.callback_at
      AND followup.result_saved_at IS NOT NULL AND followup.id <> scheduled.id
     WHERE scheduled.id IN (?)
     ORDER BY followup.call_initiated_at ASC, followup.id ASC`,
    [visibleIds],
  ) as Array<{ scheduledId: string; followupId: string; callInitiatedAt: Date; resultSavedAt: Date; connectionResult: CallingConnectionResult | null; interestStatus: CallingInterestStatus | null }>;
  const completedByAttempt = new Map<string, typeof followups[number]>();
  for (const followup of followups) if (!completedByAttempt.has(followup.scheduledId)) completedByAttempt.set(followup.scheduledId, followup);
  const now = new Date();
  return visible.map(attempt => {
    const completed = completedByAttempt.get(attempt.id);
    return {
      ...safeAttempt(attempt, attempt.customer, attempt.employee),
      callbackStatus: classifyCallingCallback(attempt.callbackAt!, completed?.resultSavedAt ?? null, now),
      completedAt: completed?.resultSavedAt ?? null,
      followup: completed ? { id: completed.followupId, callInitiatedAt: completed.callInitiatedAt, resultSavedAt: completed.resultSavedAt, connectionResult: completed.connectionResult, interestStatus: completed.interestStatus } : null,
      campaign: { id: attempt.campaignCustomer.campaign.id, code: attempt.campaignCustomer.campaign.code, name: attempt.campaignCustomer.campaign.name },
    };
  });
}
