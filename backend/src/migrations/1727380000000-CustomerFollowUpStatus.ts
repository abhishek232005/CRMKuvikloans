import { MigrationInterface, QueryRunner } from 'typeorm';

export class CustomerFollowUpStatus1727380000000 implements MigrationInterface {
  name = 'CustomerFollowUpStatus1727380000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers ADD COLUMN follow_up_type VARCHAR(40) NULL, ADD COLUMN current_status VARCHAR(80) NULL');
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers DROP COLUMN current_status, DROP COLUMN follow_up_type');
  }
}
