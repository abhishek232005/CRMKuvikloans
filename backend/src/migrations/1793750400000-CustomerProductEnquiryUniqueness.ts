import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Prevents a normalized mobile from receiving the same product enquiry twice. */
export class CustomerProductEnquiryUniqueness1793750400000 implements MigrationInterface {
  name = 'CustomerProductEnquiryUniqueness1793750400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const duplicates = await queryRunner.query(`
      SELECT REGEXP_REPLACE(mobile, '[^0-9]', '') AS normalized_mobile,
             COALESCE(preferred_loan_type, preferred_product_id) AS product_key,
             COUNT(*) AS record_count,
             GROUP_CONCAT(business_id ORDER BY created_at SEPARATOR ', ') AS customer_ids
      FROM customers
      WHERE COALESCE(preferred_loan_type, preferred_product_id) IS NOT NULL
      GROUP BY normalized_mobile, product_key
      HAVING COUNT(*) > 1
      LIMIT 10
    `);
    if (duplicates.length) {
      const examples = duplicates.map((row: { normalized_mobile: string; product_key: string; record_count: string; customer_ids: string }) =>
        `${row.normalized_mobile} / ${row.product_key} (${row.record_count} records: ${row.customer_ids})`).join('; ');
      throw new Error(`Cannot add customer enquiry uniqueness: existing duplicate mobile/product enquiries must be reviewed without deleting or merging data. Examples: ${examples}`);
    }

    await queryRunner.query(`
      ALTER TABLE customers
        ADD COLUMN enquiry_normalized_mobile VARCHAR(20)
          GENERATED ALWAYS AS (REGEXP_REPLACE(mobile, '[^0-9]', '')) STORED,
        ADD COLUMN enquiry_product_key VARCHAR(80)
          GENERATED ALWAYS AS (COALESCE(preferred_loan_type, preferred_product_id)) STORED,
        ADD UNIQUE INDEX UQ_customers_enquiry_mobile_product (enquiry_normalized_mobile, enquiry_product_key)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers DROP INDEX UQ_customers_enquiry_mobile_product, DROP COLUMN enquiry_product_key, DROP COLUMN enquiry_normalized_mobile');
  }
}
