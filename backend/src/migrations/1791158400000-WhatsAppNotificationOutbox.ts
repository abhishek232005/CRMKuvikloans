import type { MigrationInterface, QueryRunner } from 'typeorm';

export class WhatsAppNotificationOutbox1791158400000 implements MigrationInterface {
  name = 'WhatsAppNotificationOutbox1791158400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE audit_logs MODIFY action ENUM('create','update','delete','login','logout','assign','status_change','verify','approve','payout','view') NOT NULL");
    // Some established test databases contain this table but lack the migration
    // ledger row. Preserve that schema and let TypeORM record the migration.
    if (await queryRunner.hasTable('whatsapp_notification_logs')) return;
    await queryRunner.query(`CREATE TABLE whatsapp_notification_logs (
      id CHAR(36) NOT NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      module VARCHAR(40) NOT NULL,
      entity_id CHAR(36) NOT NULL,
      action VARCHAR(80) NOT NULL,
      performed_by_id CHAR(36) NULL,
      recipient VARCHAR(20) NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      status ENUM('PENDING','SENT','FAILED') NOT NULL DEFAULT 'PENDING',
      whatsapp_message_id VARCHAR(180) NULL,
      error TEXT NULL,
      sent_at DATETIME(6) NULL,
      dedupe_key CHAR(64) NOT NULL,
      attempt_count INT NOT NULL DEFAULT 0,
      next_attempt_at DATETIME(6) NULL,
      locked_until DATETIME(6) NULL,
      PRIMARY KEY (id),
      UNIQUE KEY UQ_whatsapp_notification_dedupe (dedupe_key),
      KEY IDX_whatsapp_notification_module_entity (module, entity_id),
      KEY IDX_whatsapp_notification_performed_by (performed_by_id),
      KEY IDX_whatsapp_notification_queue (status, next_attempt_at, locked_until),
      CONSTRAINT FK_whatsapp_notification_performed_by FOREIGN KEY (performed_by_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE whatsapp_notification_logs');
    await queryRunner.query("UPDATE audit_logs SET action = 'update' WHERE action = 'view'");
    await queryRunner.query("ALTER TABLE audit_logs MODIFY action ENUM('create','update','delete','login','logout','assign','status_change','verify','approve','payout') NOT NULL");
  }
}
