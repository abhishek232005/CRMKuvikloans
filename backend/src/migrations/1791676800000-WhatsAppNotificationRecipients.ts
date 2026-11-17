import type { MigrationInterface, QueryRunner } from 'typeorm';

export class WhatsAppNotificationRecipients1791676800000 implements MigrationInterface {
  name = 'WhatsAppNotificationRecipients1791676800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Preserve an existing table created before migration history was recorded.
    if (await queryRunner.hasTable('whatsapp_notification_recipients')) return;
    await queryRunner.query(`CREATE TABLE whatsapp_notification_recipients (
      id CHAR(36) NOT NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      phone_e164 VARCHAR(20) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      PRIMARY KEY (id),
      UNIQUE KEY UQ_whatsapp_recipient_phone (phone_e164),
      KEY IDX_whatsapp_recipient_active (is_active)
    ) ENGINE=InnoDB`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE whatsapp_notification_recipients');
  }
}
