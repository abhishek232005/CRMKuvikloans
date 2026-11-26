import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PerformanceCampaignSystem1795480000000 implements MigrationInterface {
  name = 'PerformanceCampaignSystem1795480000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("CREATE TABLE performance_campaign_settings (id char(36) NOT NULL, created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), starts_at date NOT NULL, ends_at date NOT NULL, lead_target int unsigned NOT NULL DEFAULT 0, PRIMARY KEY (id)) ENGINE=InnoDB");
    await queryRunner.query("CREATE TABLE performance_weekly_notifications (id char(36) NOT NULL, created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), user_id char(36) NOT NULL, week_start date NOT NULL, kind varchar(32) NOT NULL, PRIMARY KEY (id), UNIQUE KEY UQ_performance_weekly_notice (user_id, week_start, kind), KEY IDX_performance_weekly_notice_user (user_id), CONSTRAINT FK_performance_weekly_notice_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB");
  }
  async down(queryRunner: QueryRunner): Promise<void> { await queryRunner.query('DROP TABLE performance_weekly_notifications'); await queryRunner.query('DROP TABLE performance_campaign_settings'); }
}
