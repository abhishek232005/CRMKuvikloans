import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

/**
 * Calling import creates customer rows so the Calling workflow can retain
 * stable customer IDs. Those rows become CRM customers when the CRM intake
 * workflow attaches its first lead (intake_lead_id). Before that, exclude a
 * row only when the Calling link records the import batch that first created it.
 * Older CRM records reused by a Calling import remain in CRM counts.
 */
export function onlyCrmCustomers<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, alias = 'customer') {
  return query.andWhere(
    `NOT EXISTS (
      SELECT 1
      FROM calling_campaign_customers callingLink
      INNER JOIN calling_import_batches callingBatch
        ON callingBatch.id = callingLink.first_import_batch_id
        AND callingBatch.campaign_id = callingLink.campaign_id
      WHERE callingLink.customer_id = ${alias}.id
        AND ${alias}.intake_lead_id IS NULL
        AND ${alias}.created_at >= callingBatch.created_at
    )`,
  );
}

export function isCallingOnlyCustomer(input: {
  customerCreatedAt: Date | string;
  firstImportAt?: Date | string | null;
  intakeLeadId?: string | null;
}) {
  if (input.intakeLeadId || !input.firstImportAt) return false;
  return new Date(input.customerCreatedAt).getTime() >= new Date(input.firstImportAt).getTime();
}
