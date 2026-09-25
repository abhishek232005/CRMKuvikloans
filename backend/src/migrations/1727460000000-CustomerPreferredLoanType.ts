import { MigrationInterface, QueryRunner } from 'typeorm';

export class CustomerPreferredLoanType1727460000000 implements MigrationInterface {
  name = 'CustomerPreferredLoanType1727460000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers ADD COLUMN preferred_loan_type VARCHAR(80) NULL');
    await queryRunner.query("UPDATE customers c LEFT JOIN loan_products p ON p.id = c.preferred_product_id SET c.preferred_loan_type = p.name WHERE c.preferred_loan_type IS NULL AND p.name IN ('Personal Loan', 'Business Loan', 'Home Loan', 'LAP / Mortgage Loan', 'Professional Loan', 'CC / OD / Working Capital', 'Commercial Purchase Loan', 'New Car Loan', 'Used Car Loan', 'Insurance', 'Credit Card', 'Other')");
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers DROP COLUMN preferred_loan_type');
  }
}
