// This guard runs before importing DataSource or attempting a database connection.
require('./configure-disposable-clone.cjs');
require('ts-node/register/transpile-only');

const { DataSource, MigrationExecutor } = require('typeorm');
const { AppDataSource } = require('../config/data-source');
const { CallingSystemSchema1795761000000 } = require('../migrations/1795761000000-CallingSystemSchema.ts');
const { CallingSystemPermissions1795761000001 } = require('../migrations/1795761000001-CallingSystemPermissions.ts');
const { CallingImportCommit1795761000002 } = require('../migrations/1795761000002-CallingImportCommit.ts');
const { runCallingImportCommitIntegration } = require('./calling-import.commit.integration.ts');
const { runCallingPhase10WorkflowIntegration } = require('./calling-phase10.integration.ts');

const migrationClasses = [CallingSystemSchema1795761000000, CallingSystemPermissions1795761000001, CallingImportCommit1795761000002];
const migrationDataSource = new DataSource({ ...AppDataSource.options, migrations: migrationClasses });

async function main() {
  const target = JSON.parse(process.env.CALLING_DISPOSABLE_CLONE_TARGET || 'null');
  if (!target?.host || !target?.database || !target?.user || process.env.CALLING_DISPOSABLE_CLONE_VERIFIED !== '1') throw new Error('Disposable clone target guard did not complete; no database connection attempted.');
  let migrationsReady = false;
  await migrationDataSource.initialize();
  try {
    const identity = (await migrationDataSource.query('SELECT DATABASE() AS databaseName, @@hostname AS serverHostname'))[0];
    if (identity.databaseName !== target.database) throw new Error('Connected database name does not match the guarded disposable clone target.');
    console.log(`Verified disposable MySQL target ${target.host}:${target.port}/${target.database}; server reports ${identity.databaseName} on ${identity.serverHostname}.`);

    const tables = await migrationDataSource.query('SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
    const tableNames = new Set(tables.map(row => row.tableName));
    for (const required of ['users', 'teams', 'customers', 'roles', 'permissions', 'role_permissions']) {
      if (!tableNames.has(required)) throw new Error(`Disposable clone is missing required CRM base table ${required}; no Calling migration was run.`);
    }
    const callingTables = [...tableNames].filter(name => name.startsWith('calling_'));
    if (callingTables.length !== 9) throw new Error(`Expected the latest clone's nine Calling tables; found ${callingTables.length}. No migration was run.`);
    const existingCallingPermissions = await migrationDataSource.query("SELECT COUNT(*) AS count FROM permissions WHERE code LIKE 'calling.%'");
    if (Number(existingCallingPermissions[0].count) !== 12) throw new Error('Disposable clone is missing part of the source Calling RBAC baseline.');
    const pending = await new MigrationExecutor(migrationDataSource).getPendingMigrations();
    if (pending.length !== 0) throw new Error(`Disposable clone does not match the latest migrated source; pending: ${pending.map(migration => migration.name).join(', ')}.`);
    const appliedHistory = await migrationDataSource.query('SELECT name FROM migrations WHERE name IN (?,?,?)', migrationClasses.map(migration => migration.name));
    if (appliedHistory.length !== 3) throw new Error('Disposable clone migration history does not show all three Calling migrations.');
    migrationsReady = true;
    await runCallingImportCommitIntegration(migrationDataSource);
    await runCallingPhase10WorkflowIntegration(migrationDataSource);
    console.log('Disposable Calling Import Commit and Phase 10 workflow integration validations passed.');
  } finally {
    // Restore the approved Calling schema if a rollback assertion interrupted the integration suite.
    if (migrationsReady) {
      try { await migrationDataSource.runMigrations({ transaction: 'each' }); } catch (error) { console.error('Could not restore disposable clone Calling migrations:', error); }
    }
    if (migrationDataSource.isInitialized) await migrationDataSource.destroy();
  }
}

main().catch(error => { console.error('Calling import commit integration failed:', error); process.exitCode = 1; });
