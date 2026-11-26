import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PerformanceAchievementNotifications1795566400000 implements MigrationInterface {
  name = 'PerformanceAchievementNotifications1795566400000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("CREATE TABLE performance_achievement_notifications (id char(36) NOT NULL, created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), user_id char(36) NOT NULL, period_key varchar(32) NOT NULL, kind varchar(32) NOT NULL, PRIMARY KEY (id), UNIQUE KEY UQ_performance_achievement_notice (user_id, period_key, kind), KEY IDX_performance_achievement_notice_user (user_id), CONSTRAINT FK_performance_achievement_notice_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB");
  }
  async down(queryRunner: QueryRunner): Promise<void> { await queryRunner.query('DROP TABLE performance_achievement_notifications'); }
}
