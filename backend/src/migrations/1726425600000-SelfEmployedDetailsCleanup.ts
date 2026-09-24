import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Separates GST and MSME identifiers and removes retired customer profile fields. */
export class SelfEmployedDetailsCleanup1726425600000 implements MigrationInterface {
  name = 'SelfEmployedDetailsCleanup1726425600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `customers` ADD COLUMN `msme_details` varchar(255) NULL');
    for (const column of ['net_receipt', 'existing_emi', 'business_vintage_months']) {
      if (await queryRunner.hasColumn('customers', column)) {
        await queryRunner.query(`ALTER TABLE \`customers\` DROP COLUMN \`${column}\``);
      }
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `customers` DROP COLUMN `msme_details`');
    await queryRunner.query('ALTER TABLE `customers` ADD COLUMN `net_receipt` decimal(15,2) NULL, ADD COLUMN `existing_emi` decimal(15,2) NULL, ADD COLUMN `business_vintage_months` int NULL');
  }
}
