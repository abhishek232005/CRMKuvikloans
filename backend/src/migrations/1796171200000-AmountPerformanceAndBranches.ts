import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Additive amount-performance metadata and the user-supplied official branch mapping. */
export class AmountPerformanceAndBranches1796171200000 implements MigrationInterface {
  name = 'AmountPerformanceAndBranches1796171200000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE employee_monthly_targets ADD COLUMN amount_target decimal(15,2) unsigned NOT NULL DEFAULT 0");
    await queryRunner.query("ALTER TABLE loan_applications ADD COLUMN created_by_user_id char(36) NULL, ADD KEY IDX_applications_created_by_user (created_by_user_id), ADD CONSTRAINT FK_applications_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL");
    await queryRunner.query("CREATE TABLE branch_monthly_targets (id char(36) NOT NULL, created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), branch_id char(36) NOT NULL, month date NOT NULL, disbursement_target decimal(15,2) unsigned NOT NULL DEFAULT 0, PRIMARY KEY (id), UNIQUE KEY UQ_branch_monthly_targets_branch_month (branch_id, month), KEY IDX_branch_monthly_targets_branch (branch_id), KEY IDX_branch_monthly_targets_month (month), CONSTRAINT FK_branch_monthly_targets_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE) ENGINE=InnoDB");
    await queryRunner.query("INSERT IGNORE INTO branches (id, created_at, updated_at, code, name, city, status) VALUES (UUID(), NOW(6), NOW(6), 'JAIPUR', 'Jaipur Branch', 'Jaipur', 'active'), (UUID(), NOW(6), NOW(6), 'KISHANGARH', 'Kishangarh Branch', 'Kishangarh', 'active'), (UUID(), NOW(6), NOW(6), 'AJMER', 'Ajmer Branch', 'Ajmer', 'active')");
    await queryRunner.query("UPDATE users u INNER JOIN branches b ON b.code='JAIPUR' SET u.branch_id=b.id WHERE LOWER(u.email) IN ('fardeen@kuvikloans.com','deepanshireniwal@kuvikloans.com')");
    await queryRunner.query("UPDATE users u INNER JOIN branches b ON b.code='KISHANGARH' SET u.branch_id=b.id WHERE LOWER(u.email) IN ('sahil.sain@kuvikloans.com','pankaj.kumawat@kuvikloans.com')");
    await queryRunner.query("UPDATE users u INNER JOIN branches b ON b.code='AJMER' SET u.branch_id=b.id WHERE LOWER(u.email) IN ('divya@kuvikloans.com','disha.sanwariya@kuvikloans.com','jyoti@kuvikloans.com','tamnnaojwani@kuvikloans.com')");
  }
  async down(queryRunner: QueryRunner): Promise<void> { await queryRunner.query('DROP TABLE branch_monthly_targets'); await queryRunner.query('ALTER TABLE loan_applications DROP FOREIGN KEY FK_applications_created_by_user, DROP KEY IDX_applications_created_by_user, DROP COLUMN created_by_user_id'); await queryRunner.query('ALTER TABLE employee_monthly_targets DROP COLUMN amount_target'); }
}
