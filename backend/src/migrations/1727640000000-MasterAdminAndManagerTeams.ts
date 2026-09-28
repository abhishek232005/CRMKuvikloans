import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Promotes the existing operations admin and configures the requested manager teams without deleting user data. */
export class MasterAdminAndManagerTeams1727640000000 implements MigrationInterface {
  name = 'MasterAdminAndManagerTeams1727640000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE teams ADD COLUMN manager_user_id CHAR(36) NULL, ADD KEY IDX_teams_manager_user (manager_user_id), ADD CONSTRAINT FK_teams_manager_user FOREIGN KEY (manager_user_id) REFERENCES users(id)');
    await queryRunner.query("INSERT IGNORE INTO roles (id, created_at, updated_at, code, name, status) VALUES (UUID(), NOW(6), NOW(6), 'master_admin', 'Master Admin', 'active')");
    await queryRunner.query("INSERT IGNORE INTO role_permissions (id, created_at, updated_at, role_id, permission_id) SELECT UUID(), NOW(6), NOW(6), master.id, permission.id FROM roles master CROSS JOIN permissions permission WHERE master.code = 'master_admin'");
    await queryRunner.query("DELETE userRole FROM user_roles userRole INNER JOIN users user ON user.id = userRole.user_id INNER JOIN roles role ON role.id = userRole.role_id WHERE user.email = 'operations.admin@kuvikloans.com' AND role.code = 'super_admin'");
    await queryRunner.query("INSERT IGNORE INTO user_roles (id, created_at, updated_at, user_id, role_id) SELECT UUID(), NOW(6), NOW(6), user.id, role.id FROM users user INNER JOIN roles role ON role.code = 'master_admin' WHERE user.email = 'operations.admin@kuvikloans.com'");
    await queryRunner.query("INSERT INTO teams (id, created_at, updated_at, name, manager_user_id) SELECT UUID(), NOW(6), NOW(6), 'Pankaj Kumawat Team', user.id FROM users user WHERE user.email = 'pankaj.kumawat@kuvikloans.com' AND NOT EXISTS (SELECT 1 FROM teams WHERE name = 'Pankaj Kumawat Team' AND deleted_at IS NULL)");
    await queryRunner.query("INSERT INTO teams (id, created_at, updated_at, name, manager_user_id) SELECT UUID(), NOW(6), NOW(6), 'Disha Sanwariya Team', user.id FROM users user WHERE user.email = 'disha.sanwariya@kuvikloans.com' AND NOT EXISTS (SELECT 1 FROM teams WHERE name = 'Disha Sanwariya Team' AND deleted_at IS NULL)");
    await queryRunner.query("INSERT INTO teams (id, created_at, updated_at, name, manager_user_id) SELECT UUID(), NOW(6), NOW(6), 'Radha Koli Team', user.id FROM users user WHERE user.email = 'radha.koli@kuvikloans.com' AND NOT EXISTS (SELECT 1 FROM teams WHERE name = 'Radha Koli Team' AND deleted_at IS NULL)");
    await queryRunner.query("UPDATE users user INNER JOIN teams team ON team.name = 'Pankaj Kumawat Team' SET user.team_id = team.id WHERE user.email IN ('pankaj.kumawat@kuvikloans.com', 'sahil.sain@kuvikloans.com', 'divya@gmail.com', 'tamnnaojwani@gmail.com')");
    await queryRunner.query("UPDATE users user INNER JOIN teams team ON team.name = 'Disha Sanwariya Team' SET user.team_id = team.id WHERE user.email IN ('disha.sanwariya@kuvikloans.com', 'jyoti@gmail.com')");
    await queryRunner.query("UPDATE users user INNER JOIN teams team ON team.name = 'Radha Koli Team' SET user.team_id = team.id WHERE user.email IN ('radha.koli@kuvikloans.com', 'anil@gmail.com', 'fardeen@gamil.com')");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("UPDATE users SET team_id = NULL WHERE email IN ('pankaj.kumawat@kuvikloans.com', 'sahil.sain@kuvikloans.com', 'divya@gmail.com', 'tamnnaojwani@gmail.com', 'disha.sanwariya@kuvikloans.com', 'jyoti@gmail.com', 'radha.koli@kuvikloans.com', 'anil@gmail.com', 'fardeen@gamil.com')");
    await queryRunner.query("DELETE FROM teams WHERE name IN ('Pankaj Kumawat Team', 'Disha Sanwariya Team', 'Radha Koli Team')");
    await queryRunner.query("DELETE userRole FROM user_roles userRole INNER JOIN users user ON user.id = userRole.user_id INNER JOIN roles role ON role.id = userRole.role_id WHERE user.email = 'operations.admin@kuvikloans.com' AND role.code = 'master_admin'");
    await queryRunner.query("INSERT IGNORE INTO user_roles (id, created_at, updated_at, user_id, role_id) SELECT UUID(), NOW(6), NOW(6), user.id, role.id FROM users user INNER JOIN roles role ON role.code = 'super_admin' WHERE user.email = 'operations.admin@kuvikloans.com'");
    await queryRunner.query("DELETE FROM roles WHERE code = 'master_admin'");
    await queryRunner.query('ALTER TABLE teams DROP FOREIGN KEY FK_teams_manager_user, DROP KEY IDX_teams_manager_user, DROP COLUMN manager_user_id');
  }
}
