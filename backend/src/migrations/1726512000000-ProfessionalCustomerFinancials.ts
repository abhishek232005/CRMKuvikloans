import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ProfessionalCustomerFinancials1726512000000 implements MigrationInterface {
  name = 'ProfessionalCustomerFinancials1726512000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers ADD COLUMN business_vintage_months INT NULL, ADD COLUMN net_receipt DECIMAL(15,2) NULL, ADD COLUMN existing_emi DECIMAL(15,2) NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers DROP COLUMN business_vintage_months, DROP COLUMN net_receipt, DROP COLUMN existing_emi');
  }
}
