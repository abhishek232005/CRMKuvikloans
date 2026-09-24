import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds only the persisted employment-profile details not represented by Customer. */
export class CustomerEmploymentProfile1726080000000 implements MigrationInterface {
  name = 'CustomerEmploymentProfile1726080000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE customers ADD COLUMN organization_name VARCHAR(180) NULL, ADD COLUMN designation VARCHAR(100) NULL, ADD COLUMN work_location VARCHAR(255) NULL, ADD COLUMN business_address TEXT NULL',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE customers DROP COLUMN organization_name, DROP COLUMN designation, DROP COLUMN work_location, DROP COLUMN business_address',
    );
  }
}
