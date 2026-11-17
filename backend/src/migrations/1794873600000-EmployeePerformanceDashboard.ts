import type { MigrationInterface, QueryRunner } from "typeorm";

/** Additive reporting metadata; existing records and assignments remain untouched. */
export class EmployeePerformanceDashboard1794873600000 implements MigrationInterface {
  name = "EmployeePerformanceDashboard1794873600000";
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE leads ADD COLUMN created_by_user_id CHAR(36) NULL");
    await queryRunner.query("CREATE INDEX IDX_leads_created_by_user_id ON leads (created_by_user_id)");
    await queryRunner.query("ALTER TABLE leads ADD CONSTRAINT FK_leads_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL");
    await queryRunner.query("CREATE TABLE employee_monthly_targets (id char(36) NOT NULL, created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), user_id char(36) NOT NULL, month date NOT NULL, customer_target int unsigned NOT NULL DEFAULT 0, lead_target int unsigned NOT NULL DEFAULT 0, PRIMARY KEY (id), UNIQUE KEY UQ_employee_monthly_targets_user_month (user_id, month), KEY IDX_employee_monthly_targets_user_id (user_id), KEY IDX_employee_monthly_targets_month (month), CONSTRAINT FK_employee_monthly_targets_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB");
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE employee_monthly_targets");
    await queryRunner.query("ALTER TABLE leads DROP FOREIGN KEY FK_leads_created_by_user");
    await queryRunner.query("DROP INDEX IDX_leads_created_by_user_id ON leads");
    await queryRunner.query("ALTER TABLE leads DROP COLUMN created_by_user_id");
  }
}
