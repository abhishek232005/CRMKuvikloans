import { MigrationInterface, QueryRunner } from 'typeorm';

export class CustomerLeadSourceDetails1727300000000 implements MigrationInterface {
  name = 'CustomerLeadSourceDetails1727300000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers ADD COLUMN lead_source_type VARCHAR(20) NULL, ADD COLUMN employee_name VARCHAR(180) NULL, ADD COLUMN channel_name VARCHAR(180) NULL, ADD COLUMN online_source_name VARCHAR(180) NULL');
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers DROP COLUMN online_source_name, DROP COLUMN channel_name, DROP COLUMN employee_name, DROP COLUMN lead_source_type');
  }
}
