import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Allows multiple product enquiry keys to reference one existing Customer. */
export class AllowMultipleEnquiriesPerCustomer1795652800000 implements MigrationInterface {
  name = 'AllowMultipleEnquiriesPerCustomer1795652800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE customer_enquiry_keys
        DROP INDEX UQ_customer_enquiry_key_customer,
        ADD INDEX IDX_customer_enquiry_key_customer (customer_id)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const duplicates = await queryRunner.query(`
      SELECT customer_id, COUNT(*) AS record_count
      FROM customer_enquiry_keys
      GROUP BY customer_id
      HAVING COUNT(*) > 1
      LIMIT 1
    `);
    if (duplicates.length) throw new Error('Cannot restore one-enquiry-per-customer constraint while a customer has multiple enquiry keys. No records were changed.');
    await queryRunner.query(`
      ALTER TABLE customer_enquiry_keys
        DROP INDEX IDX_customer_enquiry_key_customer,
        ADD UNIQUE INDEX UQ_customer_enquiry_key_customer (customer_id)
    `);
  }
}
