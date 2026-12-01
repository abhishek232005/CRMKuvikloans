import { randomUUID } from 'node:crypto';
import { AppDataSource } from '../config/data-source';
import { AuditAction, CustomerLifecycleStatus, RecordStatus } from '../constants/enums';
import { CallingCampaignScope, CallingCampaignStatus, CallingConnectionResult, CallingInterestStatus, CallingWorkflowStatus } from '../entities/calling.enums';
import { CallingAssignment, CallingAttempt, CallingCampaign, CallingCampaignCustomer } from '../entities/calling.entities';
import { Role, User, UserRole } from '../entities/access.entities';
import { Customer } from '../entities/crm.entities';
import { AuditLog } from '../entities/work-finance.entities';
import { encryptField } from '../utils/field-crypto';

const CAMPAIGN_CODE = 'DEMO-CALLING-SYNTHETIC-01';
const DEMO_TAGS = ['DEMO', 'CALLING_DEMO'];
const outcomes = [
  { key: 'connected', connectionResult: CallingConnectionResult.CONNECTED, interestStatus: CallingInterestStatus.NOT_QUALIFIED },
  { key: 'interested', connectionResult: CallingConnectionResult.CONNECTED, interestStatus: CallingInterestStatus.INTERESTED },
  { key: 'not-interested', connectionResult: CallingConnectionResult.CONNECTED, interestStatus: CallingInterestStatus.NOT_INTERESTED },
  { key: 'not-connected', connectionResult: CallingConnectionResult.NOT_CONNECTED, interestStatus: CallingInterestStatus.NOT_QUALIFIED },
  { key: 'callback-required', connectionResult: CallingConnectionResult.CONNECTED, interestStatus: CallingInterestStatus.CALLBACK_REQUIRED },
  { key: 'wrong-number', connectionResult: CallingConnectionResult.WRONG_NUMBER, interestStatus: CallingInterestStatus.NOT_QUALIFIED },
] as const;

type VerifiedTarget = { host: string; port: number; database: string; user: string };

/** Adds one clearly marked synthetic campaign only after the guarded runner verifies the disposable DB. */
export async function runCallingDemoDisposableSeed() {
  const target = JSON.parse(process.env.CALLING_DISPOSABLE_CLONE_TARGET || 'null') as VerifiedTarget | null;
  if (process.env.CALLING_DISPOSABLE_CLONE_VERIFIED !== '1' || !target || !target.database.endsWith('_disposable_test')) {
    throw new Error('Refusing to seed: run through seed-calling-demo-disposable.cjs with an explicitly configured disposable target.');
  }

  await AppDataSource.initialize();
  try {
    const identity = (await AppDataSource.query('SELECT DATABASE() AS databaseName, @@hostname AS serverHostname'))[0] as { databaseName: string; serverHostname: string };
    if (identity.databaseName !== target.database || identity.databaseName !== AppDataSource.options.database) {
      throw new Error('Refusing to seed: connected database identity does not exactly match the guarded disposable target.');
    }

    const tableRows = await AppDataSource.query('SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()') as Array<{ tableName: string }>;
    const tables = new Set(tableRows.map(row => row.tableName));
    const requiredCallingTables = ['calling_campaigns', 'calling_campaign_teams', 'calling_campaign_admins', 'calling_import_batches', 'calling_import_rows', 'calling_campaign_customers', 'calling_assignments', 'calling_attempts', 'calling_employee_progress'];
    const missingTables = requiredCallingTables.filter(table => !tables.has(table));
    if (missingTables.length) throw new Error(`Refusing to seed: Calling schema is incomplete (${missingTables.join(', ')}); this script never runs migrations.`);
    const applied = await AppDataSource.query('SELECT name FROM migrations WHERE name IN (?,?,?)', ['CallingSystemSchema1795761000000', 'CallingSystemPermissions1795761000001', 'CallingImportCommit1795761000002']) as Array<{ name: string }>;
    if (applied.length !== 3) throw new Error('Refusing to seed: expected all three Calling migrations to be already applied on the disposable database.');

    const employeeRows = await AppDataSource.getRepository(User).createQueryBuilder('user')
      .innerJoin(UserRole, 'membership', 'membership.user_id = user.id')
      .innerJoin(Role, 'role', "role.id = membership.role_id AND LOWER(role.code) = 'sales_executive' AND role.status = :active", { active: RecordStatus.ACTIVE })
      .select(['user.id', 'user.firstName', 'user.lastName', 'user.email', 'user.teamId'])
      .where('user.status = :active AND user.deleted_at IS NULL', { active: RecordStatus.ACTIVE })
      .distinct(true).orderBy('user.id', 'ASC').getMany();
    if (!employeeRows.length) throw new Error('Refusing to seed: no active sales employees were found.');

    const actor = await AppDataSource.getRepository(User).createQueryBuilder('user')
      .innerJoin(UserRole, 'membership', 'membership.user_id = user.id')
      .innerJoin(Role, 'role', "role.id = membership.role_id AND LOWER(role.code) IN ('super_admin','master_admin') AND role.status = :active", { active: RecordStatus.ACTIVE })
      .where('user.status = :active AND user.deleted_at IS NULL', { active: RecordStatus.ACTIVE })
      .orderBy('user.id', 'ASC').getOne();
    if (!actor) throw new Error('Refusing to seed: an active Master/Super Admin fixture is required for creator and audit references.');

    const customerCount = employeeRows.length * 7;
    const businessIds = Array.from({ length: customerCount }, (_, index) => `DEMO-CALL-${String(index + 1).padStart(6, '0')}`);
    const mobiles = Array.from({ length: customerCount }, (_, index) => `000${String(index + 1).padStart(7, '0')}`);
    const [existingCampaign, existingBusinessIds, existingMobiles] = await Promise.all([
      AppDataSource.getRepository(CallingCampaign).findOneBy({ code: CAMPAIGN_CODE }),
      AppDataSource.getRepository(Customer).createQueryBuilder('customer').select('customer.businessId', 'businessId').where('customer.businessId IN (:...businessIds)', { businessIds }).getRawMany<{ businessId: string }>(),
      AppDataSource.getRepository(Customer).createQueryBuilder('customer').select('customer.mobile', 'mobile').where('customer.mobile IN (:...mobiles)', { mobiles }).getRawMany<{ mobile: string }>(),
    ]);
    if (existingCampaign || existingBusinessIds.length || existingMobiles.length) {
      throw new Error('Refusing to overwrite/reuse demo markers: the campaign code or one or more synthetic customer identifiers already exist. No records were changed.');
    }

    const now = new Date();
    const startsOn = now.toISOString().slice(0, 10);
    const ends = new Date(now);
    ends.setUTCDate(ends.getUTCDate() + 60);
    const endsOn = ends.toISOString().slice(0, 10);
    const callbackAt = new Date(now.getTime() + 48 * 60 * 60 * 1000);
    const campaignId = randomUUID();
    const result = await AppDataSource.transaction(async manager => {
      const campaign = await manager.getRepository(CallingCampaign).save({
        id: campaignId, code: CAMPAIGN_CODE, name: '[DEMO] Calling System Synthetic Campaign',
        description: 'DEMO ONLY. Contains synthetic customers and non-dialable placeholder numbers. Not for business use.',
        loanType: 'DEMO Personal Loan', startsOn, endsOn, status: CallingCampaignStatus.ACTIVE,
        scopeType: CallingCampaignScope.ORGANIZATION, createdById: actor.id, updatedById: actor.id,
      });
      await manager.getRepository(AuditLog).save({ userId: actor.id, action: AuditAction.CREATE, module: 'calling', entityType: 'CallingCampaign', entityId: campaign.id, newValue: { demo: true, code: CAMPAIGN_CODE, label: 'DEMO' } });

      let nextIndex = 0;
      let attemptCount = 0;
      let pendingCount = 0;
      for (const employee of employeeRows) {
        const employeeCustomers: Customer[] = [];
        for (let localIndex = 0; localIndex < 7; localIndex += 1) {
          const index = nextIndex++;
          employeeCustomers.push(await manager.getRepository(Customer).save({
            businessId: businessIds[index], fullName: `DEMO Calling Customer ${String(index + 1).padStart(6, '0')}`,
            mobile: mobiles[index], email: `demo-calling-${String(index + 1).padStart(6, '0')}@example.invalid`,
            lifecycleStatus: CustomerLifecycleStatus.NEW, preferredLoanType: 'DEMO Personal Loan',
            requestedLoanAmount: '100000.00', monthlyIncome: '50000.00', city: 'DEMO', state: 'DEMO',
            currentStatus: 'DEMO ONLY', createdByUserId: actor.id, tags: DEMO_TAGS,
          }));
        }
        const campaignCustomers = await manager.getRepository(CallingCampaignCustomer).save(employeeCustomers.map(customer => ({ campaignId: campaign.id, customerId: customer.id, workflowStatus: CallingWorkflowStatus.PENDING })));
        for (let localIndex = 0; localIndex < campaignCustomers.length; localIndex += 1) {
          const campaignCustomer = campaignCustomers[localIndex];
          const assignment = await manager.getRepository(CallingAssignment).save({
            campaignCustomerId: campaignCustomer.id, employeeId: employee.id, assignedById: actor.id,
            reason: 'DEMO assignment only; generated for Calling System verification.',
          });
          await manager.getRepository(AuditLog).save({ userId: actor.id, action: AuditAction.ASSIGN, module: 'calling', entityType: 'CallingAssignment', entityId: assignment.id, newValue: { demo: true, campaignId: campaign.id, campaignCustomerId: campaignCustomer.id, employeeId: employee.id } });

          if (localIndex === 6) { pendingCount += 1; continue; }
          const outcome = outcomes[localIndex];
          const initiated = new Date(now.getTime() - (localIndex + 1) * 60 * 60 * 1000);
          const savedAt = new Date(initiated.getTime() + 5 * 60 * 1000);
          const remarksEncrypted = encryptField(`DEMO: ${outcome.key.replaceAll('-', ' ')} outcome for synthetic test customer.`);
          const attempt = await manager.getRepository(CallingAttempt).save({
            campaignCustomerId: campaignCustomer.id, assignmentId: assignment.id, customerId: employeeCustomers[localIndex].id,
            employeeId: employee.id, submissionKey: `DEMO:${employee.id}:${outcome.key}`, callInitiatedAt: initiated,
            resultSavedAt: savedAt, connectionResult: outcome.connectionResult, interestStatus: outcome.interestStatus,
            callbackAt: outcome.interestStatus === CallingInterestStatus.CALLBACK_REQUIRED ? callbackAt : null,
            remarksEncrypted,
          });
          await manager.getRepository(AuditLog).save({ userId: actor.id, action: AuditAction.UPDATE, module: 'calling', entityType: 'CallingAttempt', entityId: attempt.id, newValue: { demo: true, employeeId: employee.id, campaignId: campaign.id, connectionResult: outcome.connectionResult, interestStatus: outcome.interestStatus, callbackAt: outcome.interestStatus === CallingInterestStatus.CALLBACK_REQUIRED ? callbackAt.toISOString() : null } });
          attemptCount += 1;
        }
      }
      return { campaignId: campaign.id, employeeCount: employeeRows.length, customerCount: customerCount, assignmentCount: customerCount, attemptCount, pendingCount, callbackCount: employeeRows.length };
    });

    console.log(`DEMO seed completed on ${target.database} at ${identity.serverHostname}: ${JSON.stringify(result)}`);
    return result;
  } finally {
    if (AppDataSource.isInitialized) await AppDataSource.destroy();
  }
}
