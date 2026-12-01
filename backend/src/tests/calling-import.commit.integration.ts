import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MigrationExecutor, type DataSource } from 'typeorm';
import { AppDataSource } from '../config/data-source';
import { Customer, Lead } from '../entities/crm.entities';
import { User } from '../entities/access.entities';
import { CallingCampaign, CallingCampaignCustomer, CallingImportBatch, CallingImportBatchStatus, CallingImportRow, CallingImportRowStatus } from '../entities/calling.entities';
import { AuditLog, BusinessIdSequence } from '../entities/work-finance.entities';
import { commitCallingImport } from '../services/calling-import.service';
import { normalizeIndianMobile } from '../services/calling-import-validation';
import { encryptField } from '../utils/field-crypto';
import { CALLING_PERMISSION } from '../constants/calling-permissions';

/** Explicit runner only; never included in the normal Vitest suite. Requires the guarded disposable clone runner. */
export async function runCallingImportCommitIntegration(migrationDataSource: DataSource) {
  if (process.env.CALLING_DISPOSABLE_CLONE_VERIFIED !== '1') throw new Error('Use run-calling-import-commit-integration.cjs to verify the disposable clone target first.');
  await AppDataSource.initialize();
  const campaignId = randomUUID();
  const batchId = randomUUID();
  const secondBatchId = randomUUID();
  let testCustomerId: string | undefined;
  let newMobile = '';
  let fixtureUserId: string | undefined;
  let originalCustomerSequence: string | undefined;
  try {
    const columns = await AppDataSource.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'calling_import_batches'") as Array<{ COLUMN_NAME: string }>;
    const names = new Set(columns.map(column => column.COLUMN_NAME));
    for (const required of ['reuse_existing', 'column_mapping', 'reused_rows', 'created_rows', 'skipped_rows', 'failed_rows']) assert.ok(names.has(required), `Disposable clone must already have migration column ${required}`);
    const user = await AppDataSource.getRepository(User).findOne({ where: {}, order: { createdAt: 'ASC' } });
    assert.ok(user, 'Disposable clone must contain an existing user for audit/creator foreign keys');
    fixtureUserId = user.id;
    originalCustomerSequence = (await AppDataSource.getRepository(BusinessIdSequence).findOneBy({ scope: 'customer' }))?.lastValue;
    const leadsBefore = await AppDataSource.getRepository(Lead).count();
    const customers = await AppDataSource.getRepository(Customer).find({ where: {}, take: 1000 });
    const reusable = customers.find(customer => normalizeIndianMobile(customer.mobile));
    assert.ok(reusable, 'Disposable clone must contain one existing Customer with a valid Indian mobile');
    const reusableMobile = normalizeIndianMobile(reusable.mobile)!;
    const matchingCustomers = await AppDataSource.getRepository(Customer).createQueryBuilder('customer')
      .where("REGEXP_REPLACE(customer.mobile, '[^0-9]', '') = :mobile", { mobile: reusableMobile }).andWhere('customer.deleted_at IS NULL').getMany();
    const exactMatches = matchingCustomers.filter(customer => normalizeIndianMobile(customer.mobile) === reusableMobile);
    assert.equal(exactMatches.length, 1, 'Selected existing mobile must match exactly one Customer');
    const ownerSnapshot = { id: reusable.id, businessId: reusable.businessId, createdByUserId: reusable.createdByUserId, assignedRmId: reusable.assignedRmId };
    for (let attempt = 0; attempt < 10; attempt++) {
      newMobile = `${6 + Math.floor(Math.random() * 4)}${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')}`;
      if (!customers.some(customer => normalizeIndianMobile(customer.mobile) === newMobile)) break;
    }
    assert.ok(!customers.some(customer => normalizeIndianMobile(customer.mobile) === newMobile), 'Could not allocate an unused test mobile');
    const encryptedRows = [
      { rowNumber: 2, values: ['Calling Import New Customer', newMobile] },
      { rowNumber: 3, values: [reusable.fullName, reusableMobile] },
    ].map(row => {
      const encrypted = encryptField(JSON.stringify({ headers: ['Name', 'Mobile'], values: row.values }));
      assert.ok(encrypted);
      return { batchId, rowNumber: row.rowNumber, status: CallingImportRowStatus.VALID, mappedDataEncrypted: encrypted };
    });
    const campaign = await AppDataSource.getRepository(CallingCampaign).save({ id: campaignId, code: `IT-${campaignId.slice(0, 8)}`, name: 'Disposable import integration', loanType: 'Integration' });
    const batch = await AppDataSource.getRepository(CallingImportBatch).save({
      id: batchId, campaignId: campaign.id, originalFileName: 'integration.csv', fileChecksumSha256: randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
      idempotencyKey: `integration-${batchId}`, status: CallingImportBatchStatus.READY, totalRows: 2, validRows: 2, reuseExisting: true,
      columnMapping: { fullName: 'Name', mobile: 'Mobile' },
    });
    await AppDataSource.getRepository(CallingImportRow).save(encryptedRows);
    const auth = { id: user.id, email: user.email, roles: ['master_admin'], permissions: [CALLING_PERMISSION.IMPORT] } as never;
    const excludedEncrypted = encryptField(JSON.stringify({ headers: ['Name', 'Mobile'], values: ['Excluded Row', newMobile] }));
    const duplicateEncrypted = encryptField(JSON.stringify({ headers: ['Name', 'Mobile'], values: ['Duplicate Row', newMobile] }));
    const invalidEncrypted = encryptField(JSON.stringify({ headers: ['Name', 'Mobile'], values: ['Invalid Row', '123'] }));
    assert.ok(excludedEncrypted && duplicateEncrypted && invalidEncrypted);
    await AppDataSource.getRepository(CallingImportBatch).update(batchId, { totalRows: 5, validRows: 2, invalidRows: 1, duplicateRows: 1, matchedRows: 1, newRows: 1 });
    await AppDataSource.getRepository(CallingImportRow).save([
      { batchId, rowNumber: 4, status: CallingImportRowStatus.SKIPPED, mappedDataEncrypted: excludedEncrypted },
      { batchId, rowNumber: 5, status: CallingImportRowStatus.DUPLICATE, mappedDataEncrypted: duplicateEncrypted },
      { batchId, rowNumber: 6, status: CallingImportRowStatus.INVALID, mappedDataEncrypted: invalidEncrypted, errors: [{ code: 'invalid_indian_mobile' }] },
    ]);
    // Inject a one-shot failure at the campaign-customer insert boundary. This
    // exercises the same mid-transaction rollback without requiring SUPER or
    // changing server-wide binary logging settings to create a trigger.
    const createQueryRunner = AppDataSource.createQueryRunner.bind(AppDataSource);
    let injectCampaignLinkFailure = true;
    AppDataSource.createQueryRunner = ((...args: Parameters<typeof createQueryRunner>) => {
      const runner = createQueryRunner(...args);
      const query = runner.query.bind(runner);
      runner.query = (async (sql: string, parameters?: unknown[], useStructuredResult?: true) => {
        if (injectCampaignLinkFailure && /INSERT INTO `calling_campaign_customers`/i.test(sql)) {
          injectCampaignLinkFailure = false;
          throw new Error('forced integration rollback');
        }
        return useStructuredResult ? query(sql, parameters ?? [], true) : query(sql, parameters ?? []);
      }) as typeof runner.query;
      return runner;
    }) as typeof AppDataSource.createQueryRunner;
    try {
      let rollbackError: unknown;
      await assert.rejects(commitCallingImport({ auth, campaignId, batchId }), error => { rollbackError = error; return true; });
      assert.equal(injectCampaignLinkFailure, false, `Rollback test did not reach campaign link insert: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`);
    } finally {
      AppDataSource.createQueryRunner = createQueryRunner;
    }
    const afterFailure = await AppDataSource.getRepository(Customer).findOneBy({ mobile: newMobile, fullName: 'Calling Import New Customer', createdByUserId: user.id });
    assert.equal(afterFailure, null, 'Customer insert must roll back when a later campaign-link insert fails');
    assert.equal(await AppDataSource.getRepository(CallingCampaignCustomer).countBy({ campaignId }), 0);
    const failedBatch = await AppDataSource.getRepository(CallingImportBatch).findOneByOrFail({ id: batchId });
    const failedRow = await AppDataSource.getRepository(CallingImportRow).findOneByOrFail({ batchId, rowNumber: 2 });
    assert.equal(failedBatch.status, CallingImportBatchStatus.READY);
    assert.equal(failedBatch.failedRows, 2);
    assert.equal(failedRow.status, CallingImportRowStatus.FAILED);

    const [first, concurrentRetry] = await Promise.all([
      commitCallingImport({ auth, campaignId, batchId }),
      commitCallingImport({ auth, campaignId, batchId }),
    ]);
    const committed = [first, concurrentRetry].find(result => !result.alreadyCommitted);
    const idempotentRetry = [first, concurrentRetry].find(result => result.alreadyCommitted);
    assert.ok(committed && idempotentRetry, 'Concurrent requests must yield one commit and one idempotent retry');
    assert.equal(committed.importedRows, 2);
    assert.equal(committed.createdRows, 1);
    assert.equal(committed.reusedRows, 1);
    assert.equal(committed.skippedRows, 3, 'Excluded, duplicate, and invalid rows are counted as skipped');
    assert.equal(committed.failedRows, 0);
    const finalBatch = await AppDataSource.getRepository(CallingImportBatch).findOneByOrFail({ id: batchId });
    assert.equal(finalBatch.importedRows, 2);
    assert.equal(finalBatch.reusedRows, 1);
    assert.equal(finalBatch.createdRows, 1);
    assert.equal(finalBatch.skippedRows, 3);
    assert.equal(finalBatch.failedRows, 0);
    const commitAudit = await AppDataSource.getRepository(AuditLog).findOneBy({ entityType: 'CallingImportBatch', entityId: batchId });
    assert.ok(commitAudit, 'Successful import commit must write an audit log');
    assert.equal(commitAudit.newValue?.status, CallingImportBatchStatus.COMPLETED);
    assert.equal(commitAudit.newValue?.createdRows, 1);
    assert.equal(commitAudit.newValue?.reusedRows, 1);
    assert.equal(commitAudit.newValue?.skippedRows, 3);
    assert.equal(commitAudit.newValue?.failedRows, 0);
    assert.equal(idempotentRetry.importedRows, 2);
    const row = await AppDataSource.getRepository(CallingImportRow).findOneByOrFail({ batchId, rowNumber: 2 });
    const reusedRow = await AppDataSource.getRepository(CallingImportRow).findOneByOrFail({ batchId, rowNumber: 3 });
    assert.equal(row.status, CallingImportRowStatus.IMPORTED);
    assert.equal(reusedRow.status, CallingImportRowStatus.IMPORTED);
    assert.ok(row.customerId && reusedRow.customerId);
    testCustomerId = row.customerId!;
    assert.equal(reusedRow.customerId, reusable.id, 'Existing Customer ID must be reused');
    assert.equal(await AppDataSource.getRepository(CallingCampaignCustomer).countBy({ campaignId }), 2);
    assert.equal(await AppDataSource.getRepository(Lead).count(), leadsBefore, 'Import commit must not create Leads');
    const customerAfter = await AppDataSource.getRepository(Customer).findOneByOrFail({ id: testCustomerId });
    assert.equal(customerAfter.createdByUserId, user.id);
    const reusableAfter = await AppDataSource.getRepository(Customer).findOneByOrFail({ id: reusable.id });
    assert.deepEqual({ id: reusableAfter.id, businessId: reusableAfter.businessId, createdByUserId: reusableAfter.createdByUserId, assignedRmId: reusableAfter.assignedRmId }, ownerSnapshot, 'Existing Customer identity and ownership must remain unchanged');
    assert.ok(row.payloadPurgedAt && reusedRow.payloadPurgedAt, 'Committed encrypted source payloads must be purged');

    const secondEncrypted = encryptField(JSON.stringify({ headers: ['Name', 'Mobile'], values: ['Duplicate Prevention Retry', newMobile] }));
    assert.ok(secondEncrypted);
    await AppDataSource.getRepository(CallingImportBatch).save({ id: secondBatchId, campaignId, originalFileName: 'repeat.csv', fileChecksumSha256: randomUUID().replace(/-/g, '').padEnd(64, '1').slice(0, 64), idempotencyKey: `integration-${secondBatchId}`, status: CallingImportBatchStatus.READY, totalRows: 1, validRows: 1, reuseExisting: false, columnMapping: { fullName: 'Name', mobile: 'Mobile' } });
    await AppDataSource.getRepository(CallingImportRow).save({ batchId: secondBatchId, rowNumber: 2, status: CallingImportRowStatus.VALID, mappedDataEncrypted: secondEncrypted });
    const duplicatePrevention = await commitCallingImport({ auth, campaignId, batchId: secondBatchId });
    assert.equal(duplicatePrevention.createdRows, 0);
    assert.equal(duplicatePrevention.skippedRows, 1);
    assert.equal(await AppDataSource.getRepository(Customer).countBy({ mobile: newMobile }), 1);
    assert.equal(await AppDataSource.getRepository(CallingCampaignCustomer).countBy({ campaignId }), 2);

    const executor = new MigrationExecutor(migrationDataSource);
    await executor.undoLastMigration();
    await executor.undoLastMigration();
    await executor.undoLastMigration();
    assert.ok(await AppDataSource.getRepository(Customer).findOneBy({ id: testCustomerId }), 'Rolling back all three Calling migrations must preserve committed Customer data');
    await migrationDataSource.runMigrations({ transaction: 'each' });
    const restoredColumn = await AppDataSource.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'calling_import_batches' AND COLUMN_NAME = 'reuse_existing'");
    assert.equal(restoredColumn.length, 1, 'Calling migrations must reapply after rollback validation');
    console.log('Calling import commit integration passed: concurrent retry was idempotent; one Customer/link created; no Lead created.');
  } finally {
    if (!testCustomerId && newMobile && fixtureUserId) {
      const candidate = await AppDataSource.getRepository(Customer).findOneBy({ mobile: newMobile, fullName: 'Calling Import New Customer', createdByUserId: fixtureUserId });
      testCustomerId = candidate?.id;
    }
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(AuditLog).delete([{ entityType: 'CallingImportBatch', entityId: batchId }, { entityType: 'CallingImportBatch', entityId: secondBatchId }]);
      await manager.getRepository(CallingCampaignCustomer).delete({ campaignId });
      await manager.getRepository(CallingImportRow).delete([{ batchId }, { batchId: secondBatchId }]);
      await manager.getRepository(CallingImportBatch).delete([{ id: batchId }, { id: secondBatchId }]);
      if (testCustomerId) await manager.getRepository(Customer).delete({ id: testCustomerId });
      await manager.getRepository(CallingCampaign).delete({ id: campaignId });
      if (originalCustomerSequence === undefined) await manager.getRepository(BusinessIdSequence).delete({ scope: 'customer' });
      else await manager.getRepository(BusinessIdSequence).update({ scope: 'customer' }, { lastValue: originalCustomerSequence });
    });
    await AppDataSource.destroy();
  }
}
