import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds immutable lead-share grants and one idempotent active administrator account. */
export class LeadSharingAndAdditionalAdmin1727550000000 implements MigrationInterface {
  name = 'LeadSharingAndAdditionalAdmin1727550000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE lead_shares (id char(36) NOT NULL, created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), deleted_at datetime(6) NULL, lead_id char(36) NOT NULL, shared_by_id char(36) NOT NULL, shared_to_id char(36) NOT NULL, PRIMARY KEY (id), UNIQUE KEY UQ_lead_shares_lead_to (lead_id, shared_to_id), KEY IDX_lead_shares_lead (lead_id), KEY IDX_lead_shares_by (shared_by_id), KEY IDX_lead_shares_to (shared_to_id), CONSTRAINT FK_lead_shares_lead FOREIGN KEY (lead_id) REFERENCES leads(id), CONSTRAINT FK_lead_shares_by FOREIGN KEY (shared_by_id) REFERENCES users(id), CONSTRAINT FK_lead_shares_to FOREIGN KEY (shared_to_id) REFERENCES users(id)) ENGINE=InnoDB`);
    await queryRunner.query("INSERT IGNORE INTO permissions (id, created_at, updated_at, code, module, name) VALUES (UUID(), NOW(6), NOW(6), 'leads.share', 'leads', 'leads.share')");
    await queryRunner.query("INSERT IGNORE INTO role_permissions (id, created_at, updated_at, role_id, permission_id) SELECT UUID(), NOW(6), NOW(6), r.id, p.id FROM roles r JOIN role_permissions currentMapping ON currentMapping.role_id = r.id JOIN permissions currentPermission ON currentPermission.id = currentMapping.permission_id AND currentPermission.code = 'leads.update' JOIN permissions p ON p.code = 'leads.share'");
    await queryRunner.query("INSERT IGNORE INTO users (id, created_at, updated_at, email, password_hash, first_name, last_name, status) VALUES (UUID(), NOW(6), NOW(6), 'operations.admin@kuvikloans.com', '$2b$12$ZyTvLXhgWjcTsuUUogz1.u59peG5IUVYOOkVkaydMiAZFF65jiQyy', 'Operations', 'Administrator', 'active')");
    await queryRunner.query("INSERT IGNORE INTO user_roles (id, created_at, updated_at, user_id, role_id) SELECT UUID(), NOW(6), NOW(6), u.id, r.id FROM users u JOIN roles r ON r.code = 'super_admin' WHERE u.email = 'operations.admin@kuvikloans.com'");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = 'leads.share'");
    await queryRunner.query("DELETE FROM permissions WHERE code = 'leads.share'");
    await queryRunner.query("DELETE ur FROM user_roles ur JOIN users u ON u.id = ur.user_id WHERE u.email = 'operations.admin@kuvikloans.com'");
    await queryRunner.query("DELETE FROM users WHERE email = 'operations.admin@kuvikloans.com'");
    await queryRunner.query('DROP TABLE lead_shares');
  }
}
