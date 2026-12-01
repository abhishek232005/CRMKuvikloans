// Read-only post-provision verification. Configure guard selects only the exact disposable target.
require('./configure-disposable-clone.cjs');
require('ts-node/register/transpile-only');

const { AppDataSource } = require('../config/data-source');
const TARGET = 'kuvik_calling_disposable_test';
const callingTables = [
  'calling_campaigns', 'calling_campaign_teams', 'calling_campaign_admins',
  'calling_import_batches', 'calling_import_rows', 'calling_campaign_customers',
  'calling_assignments', 'calling_attempts', 'calling_employee_progress',
];
const countTables = [
  'roles', 'permissions', 'role_permissions', 'migrations', 'users', 'user_roles',
  'teams', 'customers', 'leads', ...callingTables,
];

async function main() {
  await AppDataSource.initialize();
  try {
    const identity = (await AppDataSource.query('SELECT DATABASE() databaseName, CURRENT_USER() currentUser, @@hostname serverHostname, @@port serverPort, VERSION() mysqlVersion'))[0];
    if (identity.databaseName !== TARGET || AppDataSource.options.database !== TARGET || identity.serverHostname !== 'DESKTOP-IHFGONL' || Number(identity.serverPort) !== 3306 || identity.mysqlVersion !== '8.0.46') {
      throw new Error('Target identity does not match the approved disposable clone.');
    }
    if (!String(identity.currentUser).startsWith('calling_test_runner@')) throw new Error('Read-only verifier did not connect as the dedicated test account.');

    const tableRows = await AppDataSource.query('SELECT TABLE_NAME tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE=\'BASE TABLE\'');
    const tableNames = new Set(tableRows.map(row => row.tableName));
    const missing = callingTables.filter(name => !tableNames.has(name));
    if (missing.length) throw new Error(`Calling schema is incomplete: ${missing.join(', ')}`);
    const counts = {};
    for (const table of countTables) {
      if (!tableNames.has(table)) throw new Error(`Required fixture table is missing: ${table}`);
      counts[table] = Number((await AppDataSource.query(`SELECT COUNT(*) count FROM \`${table}\``))[0].count);
    }
    const migrations = await AppDataSource.query(
      'SELECT name FROM migrations WHERE name IN (?,?,?) ORDER BY timestamp',
      ['CallingSystemSchema1795761000000', 'CallingSystemPermissions1795761000001', 'CallingImportCommit1795761000002'],
    );
    if (migrations.length !== 3) throw new Error('The clone does not show all three Calling migrations in copied history.');
    if (callingTables.some(table => counts[table] !== 0)) throw new Error('Calling tables are not empty before demo seeding.');
    if (counts.users !== 6 || counts.user_roles !== 6 || counts.teams !== 2 || counts.customers !== 1 || counts.leads !== 0) {
      throw new Error('The clone fixture counts do not match the expected synthetic-only baseline.');
    }
    const fixture = (await AppDataSource.query('SELECT business_id businessId,full_name fullName,mobile FROM customers'))[0];
    if (!fixture?.businessId?.startsWith('CD-') || !fixture.fullName.startsWith('Calling Disposable Fixture') || !String(fixture.mobile).startsWith('6') && !String(fixture.mobile).startsWith('7') && !String(fixture.mobile).startsWith('8') && !String(fixture.mobile).startsWith('9')) {
      throw new Error('The only customer row does not match the synthetic clone fixture marker.');
    }
    const grants = await AppDataSource.query('SHOW GRANTS');
    const grantLines = grants.map(row => String(Object.values(row)[0]));
    if (grantLines.some(line => !line.includes('USAGE ON *.*') && !line.includes(`\`${TARGET}\`.*`))) throw new Error('The dedicated test user has a grant outside the disposable clone.');

    console.log(JSON.stringify({
      status: 'VERIFIED_READY_FOR_DEMO_SEED_APPROVAL',
      identity,
      tableCount: tableRows.length,
      callingTables,
      callingMigrationHistoryCount: migrations.length,
      rowCounts: counts,
      customerFixture: { businessId: fixture.businessId, fullName: fixture.fullName, mobileMasked: `******${String(fixture.mobile).slice(-4)}` },
      grantLines,
      sourceRowsCopied: 0,
      migrationsExecuted: false,
      demoSeedExecuted: false,
    }));
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch(error => {
  console.error('DISPOSABLE_CLONE_READ_ONLY_VERIFY_FAILED', error.code || error.name, error.message);
  process.exitCode = 1;
});
