import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds the persisted Customer intake details and its exact generated Lead link. */
export class CustomerLeadIntake1726252800000 implements MigrationInterface {
  name = 'CustomerLeadIntake1726252800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE customers MODIFY COLUMN lifecycle_status ENUM('NEW','ACTIVE','ASSIGNED','MEETING_PENDING_DISCUSSION','DOCUMENTS_FOLLOW_UP','LOGIN','SANCTIONED','DISBURSED','WITH_CREDIT','REJECTED','LOAN_PROCESSING','LOAN_APPROVED','LOAN_DISBURSED','LOAN_COMPLETED','INACTIVE') NOT NULL DEFAULT 'NEW'");
    await queryRunner.query("ALTER TABLE customers ADD COLUMN campaign_id CHAR(36) NULL, ADD COLUMN intake_lead_id CHAR(36) NULL, ADD COLUMN document_pending TINYINT(1) NOT NULL DEFAULT 1, ADD COLUMN ca_bank VARCHAR(255) NULL, ADD COLUMN net_receipt DECIMAL(15,2) NULL");
    await queryRunner.query('CREATE INDEX IDX_customers_campaign_id ON customers (campaign_id)');
    await queryRunner.query('CREATE UNIQUE INDEX UQ_customers_intake_lead_id ON customers (intake_lead_id)');
    await queryRunner.query('ALTER TABLE customers ADD CONSTRAINT FK_customers_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE SET NULL');
    await queryRunner.query('ALTER TABLE customers ADD CONSTRAINT FK_customers_intake_lead FOREIGN KEY (intake_lead_id) REFERENCES leads(id) ON DELETE SET NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE customers DROP FOREIGN KEY FK_customers_intake_lead');
    await queryRunner.query('ALTER TABLE customers DROP FOREIGN KEY FK_customers_campaign');
    await queryRunner.query('DROP INDEX UQ_customers_intake_lead_id ON customers');
    await queryRunner.query('DROP INDEX IDX_customers_campaign_id ON customers');
    await queryRunner.query('ALTER TABLE customers DROP COLUMN net_receipt, DROP COLUMN ca_bank, DROP COLUMN document_pending, DROP COLUMN intake_lead_id, DROP COLUMN campaign_id');
    await queryRunner.query("ALTER TABLE customers MODIFY COLUMN lifecycle_status ENUM('NEW','ACTIVE','LOAN_PROCESSING','LOAN_APPROVED','LOAN_DISBURSED','LOAN_COMPLETED','INACTIVE') NOT NULL DEFAULT 'NEW'");
  }
}
