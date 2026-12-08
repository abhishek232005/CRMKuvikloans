import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds a monetary campaign target without changing the legacy lead target. */
export class CampaignAmountTarget1796171201000 implements MigrationInterface {
  name = 'CampaignAmountTarget1796171201000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE performance_campaign_settings ADD COLUMN amount_target decimal(15,2) unsigned NOT NULL DEFAULT 0');
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE performance_campaign_settings DROP COLUMN amount_target');
  }
}
