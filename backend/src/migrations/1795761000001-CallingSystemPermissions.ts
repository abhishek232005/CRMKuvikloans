import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds Calling permissions for the existing CRM roles without creating or using an admin role. */
export class CallingSystemPermissions1795761000001 implements MigrationInterface {
  name = 'CallingSystemPermissions1795761000001';

  private readonly permissions = [
    'calling.campaigns.view', 'calling.campaigns.manage', 'calling.import',
    'calling.assign', 'calling.reassign', 'calling.queue.view',
    'calling.attempts.create', 'calling.history.view', 'calling.callbacks.manage',
    'calling.reports.view', 'calling.reports.export', 'calling.progress.manage',
  ];

  private async grant(queryRunner: QueryRunner, roleCodes: string[], permissionCodes: string[]) {
    await queryRunner.query(
      `INSERT IGNORE INTO role_permissions (id, created_at, updated_at, role_id, permission_id)
       SELECT UUID(), NOW(6), NOW(6), role.id, permission.id
       FROM roles role JOIN permissions permission ON permission.code IN (${permissionCodes.map(() => '?').join(',')})
       WHERE LOWER(role.code) IN (${roleCodes.map(() => '?').join(',')})`,
      [...permissionCodes, ...roleCodes],
    );
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const asmPermissions = [
      'calling.campaigns.view', 'calling.assign', 'calling.reassign',
      'calling.history.view', 'calling.callbacks.manage',
      'calling.reports.view', 'calling.reports.export',
    ];
    const employeePermissions = [
      'calling.campaigns.view', 'calling.queue.view', 'calling.attempts.create',
      'calling.history.view', 'calling.callbacks.manage', 'calling.progress.manage',
    ];

    for (const code of this.permissions) {
      await queryRunner.query(
        'INSERT IGNORE INTO permissions (id, created_at, updated_at, code, module, name) VALUES (UUID(), NOW(6), NOW(6), ?, ?, ?)',
        [code, 'calling', code],
      );
    }

    await this.grant(queryRunner, ['master_admin'], this.permissions);
    await this.grant(queryRunner, ['super_admin'], this.permissions);
    // Role code is case-insensitive here because the existing DB contains Area_sales_manager.
    await this.grant(queryRunner, ['area_sales_manager'], asmPermissions);
    await this.grant(queryRunner, ['sales_executive'], employeePermissions);
    // Deliberately do not create a generic admin role or grant Calling access to unrelated roles.
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const placeholders = this.permissions.map(() => '?').join(',');
    await queryRunner.query(
      `DELETE mapping FROM role_permissions mapping
       INNER JOIN permissions permission ON permission.id = mapping.permission_id
       WHERE permission.code IN (${placeholders})`,
      this.permissions,
    );
    await queryRunner.query(
      `DELETE FROM permissions WHERE code IN (${placeholders})`,
      this.permissions,
    );
  }
}
