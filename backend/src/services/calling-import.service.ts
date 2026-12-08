import { createHash } from 'node:crypto';
import path from 'node:path';
import { AppDataSource } from '../config/data-source';
import { AuditAction } from '../constants/enums';
import { CALLING_PERMISSION } from '../constants/calling-permissions';
import { CallingCampaign, CallingCampaignCustomer, CallingImportBatch, CallingImportBatchStatus, CallingImportRow, CallingImportRowStatus, CallingWorkflowStatus } from '../entities/calling.entities';
import { Customer } from '../entities/crm.entities';
import { CustomerLifecycleStatus } from '../constants/enums';
import { AuditLog } from '../entities/work-finance.entities';
import { AppError } from '../middleware/error-handler';
import { decryptField, encryptField, mobileHash } from '../utils/field-crypto';
import type { AuthenticatedUser } from './auth.service';
import { assertCampaignAccess } from './calling-access.service';
import { nextBusinessId } from './business-id.service';
import { customerIdentityLockName } from '../utils/customer-identity-lock';
import { parseCallingUpload, type ParsedCallingFile } from './calling-import-parser';
import { importFields, importMappingSchema, normalizeIndianMobile, resolveCallingImportRetry, summarizeCallingImportRows, validateMappedCallingRows } from './calling-import-validation';
export { normalizeIndianMobile, resolveCallingImportRetry, validateMappedCallingRows } from './calling-import-validation';
type ExistingMatch = { id: string; mobile: string; email?: string | null };
const safeFileName = (name: string) => path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 255) || 'import';
const encryptedJson = (value: unknown) => encryptField(JSON.stringify(value))!;
function decryptJson<T>(value: string): T {
  try {
    const plaintext = decryptField(value);
    if (!plaintext) throw new Error('empty encrypted payload');
    const parsed: unknown = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { headers?: unknown }).headers) || !Array.isArray((parsed as { values?: unknown }).values)) throw new Error('invalid encrypted payload shape');
    return parsed as T;
  } catch { throw new AppError(500, 'Staged import data could not be decrypted'); }
}

function countBatch(rows: CallingImportRow[]) {
  return summarizeCallingImportRows(rows);
}

export async function uploadCallingFile(input: { auth: AuthenticatedUser; campaignId: string; idempotencyKey: string; file?: Express.Multer.File }) {
  const { auth, campaignId, idempotencyKey } = input;
  if (!input.file) throw new AppError(400, 'An import file is required');
  await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.IMPORT);
  const parsed = await parseCallingUpload(input.file.originalname, input.file.buffer);
  const fileChecksumSha256 = createHash('sha256').update(input.file.buffer).digest('hex');
  const batches = AppDataSource.getRepository(CallingImportBatch);
  const checksumMatch = await batches.findOneBy({ campaignId, fileChecksumSha256 });
  const keyMatch = await batches.findOneBy({ campaignId, idempotencyKey });
  const retryState = resolveCallingImportRetry(checksumMatch, keyMatch);
  if (retryState === 'retry' && checksumMatch) {
    return { batch: safeBatch(checksumMatch), headers: rowHeaders(parsed), retry: true };
  }

  const batch = await AppDataSource.transaction(async manager => {
    const created = await manager.getRepository(CallingImportBatch).save({
      campaignId, uploadedById: auth.id, originalFileName: safeFileName(input.file!.originalname),
      fileChecksumSha256, idempotencyKey, status: CallingImportBatchStatus.UPLOADED,
      totalRows: parsed.rows.length,
    });
    const rowRepo = manager.getRepository(CallingImportRow);
    for (let start = 0; start < parsed.rows.length; start += 250) {
      const chunk = parsed.rows.slice(start, start + 250).map((values, index) => ({
        batchId: created.id, rowNumber: start + index + 2,
        status: CallingImportRowStatus.VALID,
        mappedDataEncrypted: encryptedJson({ headers: parsed.headers, values }),
      }));
      await rowRepo.insert(chunk);
    }
    await manager.getRepository(AuditLog).save({ userId: auth.id, action: AuditAction.CREATE, module: 'calling', entityType: 'CallingImportBatch', entityId: created.id, newValue: { campaignId, checksum: fileChecksumSha256, totalRows: parsed.rows.length } });
    return created;
  }).catch(async error => {
    const dbError = error as { code?: string; driverError?: { code?: string } };
    if (dbError.code !== 'ER_DUP_ENTRY' && dbError.driverError?.code !== 'ER_DUP_ENTRY') throw error;
    const existing = await batches.findOneBy({ campaignId, fileChecksumSha256 });
    const keyConflict = await batches.findOneBy({ campaignId, idempotencyKey });
    if (resolveCallingImportRetry(existing, keyConflict) === 'retry' && existing) return existing;
    throw error;
  });
  return { batch: safeBatch(batch), headers: rowHeaders(parsed), retry: false };
}

function rowHeaders(parsed: ParsedCallingFile) { return { headers: parsed.headers, rowCount: parsed.rows.length, supportedFields: importFields }; }
function safeBatch(batch: CallingImportBatch) {
  return { id: batch.id, campaignId: batch.campaignId, originalFileName: batch.originalFileName, status: batch.status, totalRows: batch.totalRows, validRows: batch.validRows, invalidRows: batch.invalidRows, matchedRows: batch.matchedRows, newRows: batch.newRows, duplicateRows: batch.duplicateRows, importedRows: batch.importedRows, reusedRows: batch.reusedRows, createdRows: batch.createdRows, skippedRows: batch.skippedRows, failedRows: batch.failedRows, reuseExisting: batch.reuseExisting, createdAt: batch.createdAt, completedAt: batch.completedAt ?? null };
}

function readRawRows(rows: CallingImportRow[]) {
  return rows.map(row => ({ row, raw: decryptJson<{ headers: string[]; values: unknown[] }>(row.mappedDataEncrypted) }));
}

async function findExistingMatches(processed: ReturnType<typeof validateMappedCallingRows>) {
  const mobileValues = [...new Set(processed.filter(row => !row.errors.length && row.mobile).map(row => row.mobile!))];
  const result = new Map<string, ExistingMatch[]>();
  const customers = AppDataSource.getRepository(Customer);
  for (let start = 0; start < mobileValues.length; start += 400) {
    const values = mobileValues.slice(start, start + 400);
    const rows = await customers.createQueryBuilder('customer').select(['customer.id', 'customer.mobile', 'customer.email'])
      .where("REGEXP_REPLACE(customer.mobile, '[^0-9]', '') IN (:...mobiles)", { mobiles: values })
      .andWhere('customer.deleted_at IS NULL').getMany();
    for (const customer of rows) {
      const normalized = normalizeIndianMobile(customer.mobile);
      if (normalized) result.set(`m:${normalized}`, [...(result.get(`m:${normalized}`) ?? []), { id: customer.id, mobile: customer.mobile, email: customer.email }]);
    }
  }
  return result;
}

export async function previewCallingImport(input: { auth: AuthenticatedUser; campaignId: string; batchId: string; mapping: unknown; reuseExisting: boolean; excludedRowNumbers?: number[] }) {
  const mapping = importMappingSchema.parse(input.mapping);
  await assertCampaignAccess(input.auth, input.campaignId, CALLING_PERMISSION.IMPORT);
  const batch = await AppDataSource.getRepository(CallingImportBatch).findOneBy({ id: input.batchId, campaignId: input.campaignId });
  if (!batch) throw new AppError(404, 'Import batch not found');
  if (batch.status === CallingImportBatchStatus.IMPORTING || batch.status === CallingImportBatchStatus.COMPLETED) throw new AppError(409, 'This import batch can no longer be previewed');
  const rows = await AppDataSource.getRepository(CallingImportRow).find({ where: { batchId: batch.id }, order: { rowNumber: 'ASC' }, select: ['id', 'batchId', 'rowNumber', 'status', 'mappedDataEncrypted'] });
  const excluded = new Set(input.excludedRowNumbers ?? []);
  if (excluded.size !== (input.excludedRowNumbers ?? []).length || [...excluded].some(value => !Number.isInteger(value) || !rows.some(row => row.rowNumber === value))) throw new AppError(400, 'Excluded row numbers must be unique rows from this batch');
  const processed = validateMappedCallingRows(readRawRows(rows), mapping);
  const matches = await findExistingMatches(processed);
  const suggestedCustomerByRow = new Map<number, string>();
  for (const item of processed) {
    let matchIds = new Set<string>();
    if (!item.errors.length && item.mobile) for (const match of matches.get(`m:${item.mobile}`) ?? []) matchIds.add(match.id);
    if (matchIds.size > 1) item.errors.push({ field: 'row', code: 'ambiguous_customer_match' });
    const matchedCustomerId = matchIds.size === 1 ? [...matchIds][0] : null;
    if (matchedCustomerId && !item.errors.length) suggestedCustomerByRow.set(item.row.rowNumber, matchedCustomerId);
    const isDuplicate = item.errors.some(error => error.code === 'duplicate_in_file');
    item.row.status = excluded.has(item.row.rowNumber) ? CallingImportRowStatus.SKIPPED : item.errors.length ? (isDuplicate ? CallingImportRowStatus.DUPLICATE : CallingImportRowStatus.INVALID) : matchedCustomerId && input.reuseExisting ? CallingImportRowStatus.MATCHED : CallingImportRowStatus.VALID;
    item.row.mobileMatchHash = item.mobile ? mobileHash(item.mobile) : null;
    item.row.customerId = matchedCustomerId && !item.errors.length ? matchedCustomerId : null;
    item.row.errors = item.errors;
  }
  const summary = countBatch(processed.map(item => item.row));
  await AppDataSource.transaction(async manager => {
    await manager.getRepository(CallingImportRow).save(processed.map(item => item.row), { chunk: 250 });
    await manager.getRepository(CallingImportBatch).update(batch.id, { ...summary, reuseExisting: input.reuseExisting, columnMapping: mapping, reusedRows: 0, createdRows: 0, skippedRows: summary.totalRows - summary.validRows - summary.invalidRows - summary.duplicateRows, failedRows: 0, status: CallingImportBatchStatus.READY });
    await manager.getRepository(AuditLog).save({ userId: input.auth.id, action: AuditAction.UPDATE, module: 'calling', entityType: 'CallingImportBatch', entityId: batch.id, newValue: { status: CallingImportBatchStatus.READY, ...summary } });
  });
  return {
    batch: { ...safeBatch(batch), ...summary, status: CallingImportBatchStatus.READY },
    rows: processed.map(({ row, mapped, errors, mobile }) => ({ rowNumber: row.rowNumber, status: row.status, mapped, errors, mobileMatchHash: mobile ? mobileHash(mobile).slice(0, 12) : null, existingCustomerId: suggestedCustomerByRow.get(row.rowNumber) ?? null, reuseExisting: Boolean(input.reuseExisting && row.customerId) })),
    summary,
  };
}

type CommitCounts = { importedRows: number; reusedRows: number; createdRows: number; skippedRows: number; failedRows: number };
const commitResult = (batch: CallingImportBatch) => ({
  batchId: batch.id, status: batch.status, totalRows: batch.totalRows, importedRows: batch.importedRows,
  reusedRows: batch.reusedRows, createdRows: batch.createdRows, skippedRows: batch.skippedRows,
  failedRows: batch.failedRows, completedAt: batch.completedAt ?? null,
});

/**
 * Finalize a READY preview in one transaction. The batch row serializes retries
 * for a batch; MySQL advisory locks serialize overlapping normalized mobiles
 * across concurrent import batches, including the no-existing-row case.
 */
export async function commitCallingImport(input: { auth: AuthenticatedUser; campaignId: string; batchId: string }) {
  const { auth, campaignId, batchId } = input;
  await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.IMPORT);
  const runner = AppDataSource.createQueryRunner();
  const acquiredLocks: string[] = [];
  let candidateRows: CallingImportRow[] = [];
  let failureToReport: unknown;
  try {
    await runner.connect();
    await runner.startTransaction();
    const batch = await runner.manager.getRepository(CallingImportBatch).createQueryBuilder('batch')
      .setLock('pessimistic_write').where('batch.id = :batchId AND batch.campaign_id = :campaignId', { batchId, campaignId }).getOne();
    if (!batch) throw new AppError(404, 'Import batch not found');
    if (batch.status === CallingImportBatchStatus.COMPLETED) {
      await runner.commitTransaction();
      return { ...commitResult(batch), alreadyCommitted: true };
    }
    if (batch.status !== CallingImportBatchStatus.READY || !batch.columnMapping) throw new AppError(409, 'Only a successfully previewed import batch can be committed');

    const rows = await runner.manager.getRepository(CallingImportRow).createQueryBuilder('row')
      .addSelect('row.mappedDataEncrypted').setLock('pessimistic_write')
      .where('row.batch_id = :batchId', { batchId }).orderBy('row.rowNumber', 'ASC').getMany();
    candidateRows = rows.filter(row => [CallingImportRowStatus.VALID, CallingImportRowStatus.MATCHED, CallingImportRowStatus.FAILED].includes(row.status));
    if (!candidateRows.length) throw new AppError(409, 'No valid rows are available to import; correct the required fields and preview again');
    const validated = validateMappedCallingRows(readRawRows(candidateRows), batch.columnMapping);
    const validCandidates = validated.filter(item => !item.errors.length && item.mobile);
    if (validCandidates.length !== candidateRows.length) throw new AppError(409, 'Import preview is stale or contains invalid rows; preview it again');

    const lockNames = [...new Set(validCandidates.flatMap(item => [
      customerIdentityLockName('mobile', item.mobile!),
      ...(item.email ? [customerIdentityLockName('email', item.email)] : []),
    ]))].sort();
    for (const lockName of lockNames) {
      const lockResult = await runner.query('SELECT GET_LOCK(?, 10) AS acquired', [lockName]) as Array<{ acquired: number | null }>;
      if (Number(lockResult[0]?.acquired) !== 1) throw new AppError(409, 'Import is busy; retry the commit shortly');
      acquiredLocks.push(lockName);
    }

    const counts: CommitCounts = { importedRows: 0, reusedRows: 0, createdRows: 0, skippedRows: 0, failedRows: 0 };
    const customerRepo = runner.manager.getRepository(Customer);
    const campaignCustomerRepo = runner.manager.getRepository(CallingCampaignCustomer);
    const errorsByRow = new Map<number, Array<{ field: string; code: string }>>();
    for (const item of validated) {
      if (item.errors.length || !item.mobile) { counts.skippedRows++; item.row.status = CallingImportRowStatus.SKIPPED; item.row.errors = item.errors; continue; }
      const candidates = await customerRepo.createQueryBuilder('customer').where("REGEXP_REPLACE(customer.mobile, '[^0-9]', '') = :mobile", { mobile: item.mobile })
        .andWhere('customer.deleted_at IS NULL').setLock('pessimistic_write').getMany();
      const matching = candidates.filter(customer => normalizeIndianMobile(customer.mobile) === item.mobile);
      if (matching.length > 1) {
        errorsByRow.set(item.row.rowNumber, [{ field: 'mobile', code: 'ambiguous_customer_match' }]);
        throw new AppError(409, 'More than one existing Customer has this verified mobile; no rows were committed');
      }
      let customer = matching[0];
      if (customer && !batch.reuseExisting) { counts.skippedRows++; item.row.status = CallingImportRowStatus.SKIPPED; item.row.errors = [{ field: 'mobile', code: 'existing_customer_reuse_not_selected' }]; continue; }
      if (!customer && item.email) {
        const emailMatch = await customerRepo.createQueryBuilder('customer').where('LOWER(customer.email) = :email', { email: item.email })
          .andWhere('customer.deleted_at IS NULL').getOne();
        if (emailMatch) { counts.skippedRows++; item.row.status = CallingImportRowStatus.SKIPPED; item.row.errors = [{ field: 'email', code: 'email_matches_different_mobile' }]; continue; }
      }
      if (customer) counts.reusedRows++;
      else {
        customer = customerRepo.create({
          businessId: await nextBusinessId(runner.manager, 'customer'),
          fullName: item.mapped.fullName!, mobile: item.mobile,
          lifecycleStatus: CustomerLifecycleStatus.NEW,
          ...(item.mapped.alternateMobile ? { alternateMobile: item.mapped.alternateMobile } : {}),
          ...(item.email ? { email: item.email } : {}),
          ...(item.mapped.city ? { city: item.mapped.city } : {}),
          ...(item.mapped.state ? { state: item.mapped.state } : {}),
          ...(item.mapped.employmentType ? { employmentType: item.mapped.employmentType } : {}),
          ...(item.mapped.monthlyIncome ? { monthlyIncome: item.mapped.monthlyIncome } : {}),
          ...(item.mapped.requiredLoanAmount ? { requestedLoanAmount: item.mapped.requiredLoanAmount } : {}),
          ...(item.mapped.loanType ? { preferredLoanType: item.mapped.loanType } : {}),
          createdByUserId: auth.id,
        });
        customer = await customerRepo.save(customer);
        counts.createdRows++;
      }
      let campaignCustomer = await campaignCustomerRepo.findOneBy({ campaignId, customerId: customer.id });
      if (!campaignCustomer) {
        campaignCustomer = await campaignCustomerRepo.save(campaignCustomerRepo.create({ campaignId, customerId: customer.id, firstImportBatchId: batch.id, workflowStatus: CallingWorkflowStatus.PENDING }));
      }
      item.row.customerId = customer.id;
      item.row.status = CallingImportRowStatus.IMPORTED;
      item.row.errors = errorsByRow.get(item.row.rowNumber) ?? null;
      counts.importedRows++;
    }

    const committedAt = new Date();
    batch.status = CallingImportBatchStatus.COMPLETED;
    batch.importedRows = counts.importedRows;
    batch.reusedRows = counts.reusedRows;
    batch.createdRows = counts.createdRows;
    batch.skippedRows = rows.filter(row => [CallingImportRowStatus.INVALID, CallingImportRowStatus.DUPLICATE, CallingImportRowStatus.SKIPPED].includes(row.status)).length;
    batch.failedRows = 0;
    batch.completedAt = committedAt;
    // Source rows may contain PII not represented in CRM columns; purge it once the batch is final.
    for (const row of rows) {
      row.mappedDataEncrypted = encryptedJson({ headers: [], values: [] });
      row.payloadPurgedAt = committedAt;
    }
    await runner.manager.getRepository(CallingImportBatch).save(batch);
    await runner.manager.getRepository(CallingImportRow).save(rows);
    await runner.manager.getRepository(AuditLog).save({ userId: auth.id, action: AuditAction.UPDATE, module: 'calling', entityType: 'CallingImportBatch', entityId: batch.id, newValue: { status: batch.status, importedRows: batch.importedRows, reusedRows: batch.reusedRows, createdRows: batch.createdRows, skippedRows: batch.skippedRows, failedRows: batch.failedRows } });
    await runner.commitTransaction();
    return { ...commitResult(batch), alreadyCommitted: false };
  } catch (error) {
    failureToReport = error;
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    if (!(error instanceof AppError && [400, 404, 409].includes(error.statusCode)) && candidateRows.length) {
      try {
        await AppDataSource.transaction(async manager => {
          const rowRepo = manager.getRepository(CallingImportRow);
          const candidateIds = candidateRows.map(row => row.id);
          const retryRows = candidateIds.length ? await rowRepo.createQueryBuilder('row').where('row.id IN (:...candidateIds)', { candidateIds }).getMany() : [];
          for (const row of retryRows) { row.status = CallingImportRowStatus.FAILED; row.errors = [{ code: 'commit_failed' }]; }
          if (retryRows.length) await rowRepo.save(retryRows);
          await manager.getRepository(CallingImportBatch).update({ id: batchId, campaignId }, { failedRows: retryRows.length });
        });
      } catch { /* preserve the original error; no partial business transaction committed */ }
    }
    throw failureToReport;
  } finally {
    for (const lockName of acquiredLocks.reverse()) {
      try { await runner.query('SELECT RELEASE_LOCK(?)', [lockName]); } catch { /* connection close also releases MySQL named locks */ }
    }
    await runner.release();
  }
}

export async function listCallingImportBatches(auth: AuthenticatedUser, campaignId: string) {
  await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.IMPORT);
  const batches = await AppDataSource.getRepository(CallingImportBatch).find({ where: { campaignId }, order: { createdAt: 'DESC' }, take: 100 });
  return batches.map(safeBatch);
}

export async function getCallingImportBatch(auth: AuthenticatedUser, campaignId: string, batchId: string) {
  await assertCampaignAccess(auth, campaignId, CALLING_PERMISSION.IMPORT);
  const batch = await AppDataSource.getRepository(CallingImportBatch).findOneBy({ id: batchId, campaignId });
  if (!batch) throw new AppError(404, 'Import batch not found');
  const rows = await AppDataSource.getRepository(CallingImportRow).find({ where: { batchId }, order: { rowNumber: 'ASC' }, select: ['rowNumber', 'status', 'errors', 'customerId', 'mappedDataEncrypted', 'payloadPurgedAt'] });
  const payloadAvailable = rows.length > 0 && rows.every(row => !row.payloadPurgedAt);
  const rawRows = payloadAvailable ? readRawRows(rows) : [];
  const headers = rawRows[0]?.raw.headers ?? [];
  const mappedRows = payloadAvailable && batch.columnMapping ? validateMappedCallingRows(rawRows, batch.columnMapping) : [];
  const mappedByRow = new Map(mappedRows.map(item => [item.row.rowNumber, item]));
  return {
    batch: safeBatch(batch),
    headers,
    columnMapping: batch.columnMapping ?? null,
    payloadAvailable,
    rows: rows.map(row => {
      const mapped = mappedByRow.get(row.rowNumber);
      return {
        rowNumber: row.rowNumber,
        status: batch.status === CallingImportBatchStatus.UPLOADED ? 'UNVALIDATED' : row.status,
        mapped: mapped?.mapped,
        errors: mapped?.errors ?? row.errors ?? [],
        existingCustomerId: row.customerId ?? null,
      };
    }),
  };
}

