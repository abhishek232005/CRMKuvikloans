import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Gives Eligibility its own page/API permission instead of inheriting it from Leads access. */
export class EligibilityViewPermission1792454400000 implements MigrationInterface {
  name = 'EligibilityViewPermission1792454400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT IGNORE INTO permissions (id, created_at, updated_at, code, module, name)
      VALUES (UUID(), NOW(6), NOW(6), 'eligibility.view', 'eligibility', 'eligibility.view')
    `);
    await queryRunner.query(`
      INSERT IGNORE INTO role_permissions (id, created_at, updated_at, role_id, permission_id)
      SELECT UUID(), NOW(6), NOW(6), role.id, permission.id
      FROM roles role
      INNER JOIN permissions permission ON permission.code = 'eligibility.view'
      WHERE LOWER(role.code) IN ('super_admin', 'master_admin')
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE grantRow FROM role_permissions grantRow
      INNER JOIN permissions permission ON permission.id = grantRow.permission_id
      WHERE permission.code = 'eligibility.view'
    `);
    await queryRunner.query("DELETE FROM permissions WHERE code = 'eligibility.view'");
  }
}
