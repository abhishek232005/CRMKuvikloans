import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProfessionalCustomerDetails1726339200000 implements MigrationInterface {
  name = 'ProfessionalCustomerDetails1726339200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `customers` ADD `professional_type` varchar(20) NULL');
    await queryRunner.query('ALTER TABLE `customers` ADD `registration_number` varchar(100) NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `customers` DROP COLUMN `registration_number`');
    await queryRunner.query('ALTER TABLE `customers` DROP COLUMN `professional_type`');
  }
}
