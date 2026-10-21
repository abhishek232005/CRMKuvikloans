import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Grants the Area Sales Manager read access to the two authorized CRM modules. */
export class PankajCrmReadAccess1792195200000 implements MigrationInterface {
  name = 'PankajCrmReadAccess1792195200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT IGNORE INTO role_permissions (id, created_at, updated_at, role_id, permission_id)
      SELECT UUID(), NOW(6), NOW(6), role.id, permission.id
      FROM users pankaj
      INNER JOIN user_roles membership ON membership.user_id = pankaj.id
      INNER JOIN roles role ON role.id = membership.role_id
      INNER JOIN permissions permission ON permission.code IN ('customers.view', 'leads.view')
      WHERE LOWER(pankaj.email) = 'pankaj.kumawat@kuvikloans.com'
        AND LOWER(role.code) = 'area_sales_manager'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE grantRow FROM role_permissions grantRow
      INNER JOIN roles role ON role.id = grantRow.role_id
      INNER JOIN user_roles membership ON membership.role_id = role.id
      INNER JOIN users pankaj ON pankaj.id = membership.user_id
      INNER JOIN permissions permission ON permission.id = grantRow.permission_id
      WHERE LOWER(pankaj.email) = 'pankaj.kumawat@kuvikloans.com'
        AND LOWER(role.code) = 'area_sales_manager'
        AND permission.code IN ('customers.view', 'leads.view')
    `);
  }
}
