import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Enforces the enquiry uniqueness rule for forward writes without changing
 * historical customer rows. Legacy duplicate enquiries remain readable and
 * auditable; new writes are guarded by both validation and this key table.
 */
export class CustomerProductEnquiryUniqueness1793750400000 implements MigrationInterface {
  name = 'CustomerProductEnquiryUniqueness1793750400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE customer_enquiry_keys (
        id CHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        customer_id CHAR(36) NOT NULL,
        normalized_mobile VARCHAR(20) NOT NULL,
        product_key VARCHAR(80) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_customer_enquiry_key_customer (customer_id),
        UNIQUE KEY UQ_customer_enquiry_mobile_product (normalized_mobile, product_key),
        CONSTRAINT FK_customer_enquiry_key_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE customer_enquiry_keys');
  }
}
