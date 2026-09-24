import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds optional ownership for newly-created Customers without altering legacy data. */
export class CustomerOwnership1726166400000 implements MigrationInterface {
  name = 'CustomerOwnership1726166400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers ADD COLUMN created_by_user_id CHAR(36) NULL');
    await queryRunner.query('CREATE INDEX IDX_customers_created_by_user_id ON customers (created_by_user_id)');
    await queryRunner.query('ALTER TABLE customers ADD CONSTRAINT FK_customers_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers DROP FOREIGN KEY FK_customers_created_by_user');
    await queryRunner.query('DROP INDEX IDX_customers_created_by_user_id ON customers');
    await queryRunner.query('ALTER TABLE customers DROP COLUMN created_by_user_id');
  }
}
