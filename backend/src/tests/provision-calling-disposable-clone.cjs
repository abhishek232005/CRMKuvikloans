/*
 * Provision a schema-only Calling integration clone. This script fails closed:
 * it reads test_kvuik_crm, creates only kuvik_calling_disposable_test, creates
 * one clone-scoped test account, and never copies source rows.
 */
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');

const SOURCE = 'test_kvuik_crm';
const TARGET = 'kuvik_calling_disposable_test';
const TEST_USER = 'calling_test_runner';
const HOST = 'localhost';
const PORT = 3306;
const EXPECTED_SERVER = 'DESKTOP-IHFGONL';
const ENV_FILE = path.resolve(__dirname, '../../../backend/.env');
const quoteId = value => `\`${String(value).replace(/`/g, '``')}\``;
const stable = value => JSON.stringify(value);

async function rows(connection, query, values) {
  const [result] = await connection.query(query, values);
  return result;
}

async function schemaObjects(connection, schema) {
  const [columns, indexes, checks, foreignKeys, tables] = await Promise.all([
    rows(connection, `SELECT TABLE_NAME tableName,COLUMN_NAME columnName,ORDINAL_POSITION ordinalPosition,COLUMN_DEFAULT columnDefault,IS_NULLABLE isNullable,DATA_TYPE dataType,CHARACTER_MAXIMUM_LENGTH charLength,CHARACTER_OCTET_LENGTH octetLength,NUMERIC_PRECISION numericPrecision,NUMERIC_SCALE numericScale,DATETIME_PRECISION datetimePrecision,CHARACTER_SET_NAME charset,COLLATION_NAME collation,COLUMN_TYPE columnType,EXTRA extra,GENERATION_EXPRESSION generationExpression FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME,ORDINAL_POSITION`, [schema]),
    rows(connection, `SELECT TABLE_NAME tableName,INDEX_NAME indexName,NON_UNIQUE nonUnique,SEQ_IN_INDEX seqInIndex,COLUMN_NAME columnName,COLLATION collation,SUB_PART subPart,INDEX_TYPE indexType,EXPRESSION expressionValue,IS_VISIBLE isVisible,INDEX_COMMENT indexComment FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX`, [schema]),
    rows(connection, `SELECT tc.TABLE_NAME tableName,cc.CHECK_CLAUSE checkClause FROM information_schema.TABLE_CONSTRAINTS tc JOIN information_schema.CHECK_CONSTRAINTS cc ON cc.CONSTRAINT_SCHEMA=tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME=tc.CONSTRAINT_NAME WHERE tc.CONSTRAINT_SCHEMA=? AND tc.CONSTRAINT_TYPE='CHECK' ORDER BY tc.TABLE_NAME,cc.CHECK_CLAUSE`, [schema]),
    rows(connection, `SELECT k.TABLE_NAME tableName,k.CONSTRAINT_NAME constraintName,k.COLUMN_NAME columnName,k.REFERENCED_TABLE_NAME referencedTable,k.REFERENCED_COLUMN_NAME referencedColumn,k.ORDINAL_POSITION ordinalPosition,r.DELETE_RULE deleteRule,r.UPDATE_RULE updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.CONSTRAINT_SCHEMA=? AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION`, [schema]),
    rows(connection, `SELECT TABLE_NAME tableName,ENGINE engine,TABLE_COLLATION tableCollation,ROW_FORMAT rowFormat,TABLE_COMMENT tableComment,CREATE_OPTIONS createOptions FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME`, [schema]),
  ]);
  return {
    columns,
    indexes,
    checks,
    foreignKeys,
    tables: tables.map(table => ({ ...table, createOptions: String(table.createOptions ?? '').replace(/AUTO_INCREMENT=\d+/g, '').trim() })),
  };
}

async function countSchemaRows(connection, schema, tableNames) {
  const counts = {};
  for (const tableName of tableNames) {
    const result = await rows(connection, `SELECT COUNT(*) count FROM ${quoteId(schema)}.${quoteId(tableName)}`);
    counts[tableName] = Number(result[0].count);
  }
  return counts;
}

function makeForeignKeys(rowsForKeys) {
  const groups = new Map();
  for (const row of rowsForKeys) {
    const key = `${row.tableName}\u0000${row.constraintName}`;
    const group = groups.get(key) ?? { tableName: row.tableName, constraintName: row.constraintName, referencedTable: row.referencedTable, deleteRule: row.deleteRule, updateRule: row.updateRule, columns: [], referencedColumns: [] };
    group.columns[row.ordinalPosition - 1] = row.columnName;
    group.referencedColumns[row.ordinalPosition - 1] = row.referencedColumn;
    groups.set(key, group);
  }
  return [...groups.values()];
}

function foreignKeySql(fk) {
  const rule = value => {
    const normalized = String(value).toUpperCase();
    if (!['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION', 'SET DEFAULT'].includes(normalized)) throw new Error('Unexpected foreign-key action; refusing clone DDL.');
    return normalized;
  };
  return `ALTER TABLE ${quoteId(TARGET)}.${quoteId(fk.tableName)} ADD CONSTRAINT ${quoteId(fk.constraintName)} FOREIGN KEY (${fk.columns.map(quoteId).join(',')}) REFERENCES ${quoteId(TARGET)}.${quoteId(fk.referencedTable)} (${fk.referencedColumns.map(quoteId).join(',')}) ON DELETE ${rule(fk.deleteRule)} ON UPDATE ${rule(fk.updateRule)}`;
}

async function verifyTarget(sourceConnection, targetConnection) {
  const sourceMeta = await schemaObjects(sourceConnection, SOURCE);
  const targetMeta = await schemaObjects(targetConnection, TARGET);
  const compare = ['tables', 'columns', 'indexes', 'checks', 'foreignKeys'];
  const differences = {};
  for (const name of compare) differences[name] = stable(sourceMeta[name]) === stable(targetMeta[name]) ? 0 : 1;
  if (compare.some(name => differences[name] !== 0)) throw new Error(`Clone schema consistency verification failed (${JSON.stringify(differences)}).`);
  if (targetMeta.tables.length !== sourceMeta.tables.length) throw new Error('Clone table count does not match source.');
  const triggers = await rows(sourceConnection, 'SELECT COUNT(*) count FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=?', [SOURCE]);
  const views = await rows(sourceConnection, 'SELECT COUNT(*) count FROM information_schema.VIEWS WHERE TABLE_SCHEMA=?', [SOURCE]);
  const routines = await rows(sourceConnection, 'SELECT COUNT(*) count FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=?', [SOURCE]);
  const events = await rows(sourceConnection, 'SELECT COUNT(*) count FROM information_schema.EVENTS WHERE EVENT_SCHEMA=?', [SOURCE]);
  for (const [label, result] of [['triggers', triggers], ['views', views], ['routines', routines], ['events', events]]) {
    if (Number(result[0].count) !== 0) throw new Error(`Source has ${label}; this provisioner refuses to omit them.`);
  }
  const targetSpecial = await rows(targetConnection, `SELECT (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=?) triggers,(SELECT COUNT(*) FROM information_schema.VIEWS WHERE TABLE_SCHEMA=?) views,(SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=?) routines,(SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA=?) events`, [TARGET, TARGET, TARGET, TARGET]);
  if (targetSpecial[0].triggers || targetSpecial[0].views || targetSpecial[0].routines || targetSpecial[0].events) throw new Error('Unexpected trigger/view/routine/event in schema-only clone.');
  const targetTablesWithRows = [];
  for (const table of targetMeta.tables) {
    const result = await rows(targetConnection, `SELECT COUNT(*) count FROM ${quoteId(TARGET)}.${quoteId(table.tableName)}`);
    if (Number(result[0].count) !== 0) targetTablesWithRows.push(table.tableName);
  }
  if (targetTablesWithRows.length) throw new Error(`Expected schema-only clone, but target tables contain rows: ${targetTablesWithRows.join(', ')}.`);
  return { tableCount: targetMeta.tables.length, columnCount: targetMeta.columns.length, indexRows: targetMeta.indexes.length, checkCount: targetMeta.checks.length, foreignKeyCount: makeForeignKeys(targetMeta.foreignKeys).length, triggers: 0, views: 0, routines: 0, events: 0 };
}

async function main() {
  const envText = fs.readFileSync(ENV_FILE, 'utf8');
  const env = dotenv.parse(envText);
  if (!env.DB_PASSWORD) throw new Error('DB_PASSWORD is missing or empty in the secure backend/.env file.');
  if (env.DB_HOST !== HOST || Number(env.DB_PORT) !== PORT || env.DB_USER !== 'root' || env.DB_NAME !== SOURCE || env.NODE_ENV === 'production') {
    throw new Error('Secure .env source identity does not match the explicitly approved local test database.');
  }
  if (env.TEST_DB_HOST !== HOST || Number(env.TEST_DB_PORT) !== PORT || env.TEST_DB_NAME !== TARGET || env.TEST_DB_USER !== TEST_USER || !env.TEST_DB_PASSWORD) {
    throw new Error('Existing secure TEST_DB configuration does not match the exact approved disposable clone.');
  }

  const password = env.TEST_DB_PASSWORD;
  const runMarker = randomBytes(6).toString('hex');
  const users = Object.fromEntries(['master_admin', 'super_admin', 'area_sales_manager', 'sales_executive', 'sales_executive_second', 'sales_executive_outside'].map(role => [role, { id: randomUUID(), email: `calling-${role}-${runMarker}@example.test` }]));
  const teamIds = { authorized: randomUUID(), outside: randomUUID() };
  const customerId = randomUUID();
  const customerMobile = `${6 + randomBytes(1)[0] % 4}${String(100000000 + randomBytes(4).readUInt32BE(0) % 900000000).padStart(9, '0')}`;
  const fixtureBusinessId = `CD-${runMarker.toUpperCase()}`;

  const source = await mysql.createConnection({ host: HOST, port: PORT, user: 'root', password: env.DB_PASSWORD, database: SOURCE, connectTimeout: 5000, multipleStatements: false });
  let targetConnection;
  let stage = 'source identity verification';
  try {
    const identity = (await rows(source, 'SELECT DATABASE() databaseName,@@hostname serverHostname,@@port serverPort,VERSION() mysqlVersion', []))[0];
    if (identity.databaseName !== SOURCE || identity.serverHostname !== EXPECTED_SERVER || Number(identity.serverPort) !== PORT || identity.mysqlVersion !== '8.0.46') {
      throw new Error('Connected source server/database identity did not match the approved MySQL 8.0.46 target.');
    }
    const existingTarget = await rows(source, 'SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [TARGET]);
    if (existingTarget.length) throw new Error('Target database already exists; refusing to overwrite or reuse it.');
    const existingAccount = await rows(source, 'SELECT User FROM mysql.user WHERE User=? AND Host=?', [TEST_USER, 'localhost']);
    if (existingAccount.length !== 1) throw new Error('Dedicated test account is absent; refusing to create or guess credentials.');
    const exactGrantee = `CONCAT(CHAR(39),'${TEST_USER}',CHAR(39),'@',CHAR(39),'localhost',CHAR(39))`;
    const accountSchemaGrants = await rows(source, `SELECT TABLE_SCHEMA schemaName,PRIVILEGE_TYPE privilege FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE=${exactGrantee}`);
    const accountGlobalGrants = await rows(source, `SELECT PRIVILEGE_TYPE privilege FROM information_schema.USER_PRIVILEGES WHERE GRANTEE=${exactGrantee}`);
    const expectedPrivileges = ['ALTER', 'CREATE', 'DELETE', 'DROP', 'INDEX', 'INSERT', 'REFERENCES', 'SELECT', 'TRIGGER', 'UPDATE'];
    const actualPrivileges = accountSchemaGrants.map(row => String(row.privilege)).sort();
    if (accountSchemaGrants.some(row => row.schemaName !== TARGET) || JSON.stringify(actualPrivileges) !== JSON.stringify(expectedPrivileges) || accountGlobalGrants.length !== 1 || String(accountGlobalGrants[0].privilege) !== 'USAGE') throw new Error('Existing test account grants are broader than or different from the exact clone privileges.');
    const grantText = [`GRANT USAGE ON *.* TO [dedicated clone account]`, `GRANT ${actualPrivileges.join(', ')} ON ${quoteId(TARGET)}.* TO [dedicated clone account]`];
    const sourceSchema = (await rows(source, 'SELECT DEFAULT_CHARACTER_SET_NAME charsetName,DEFAULT_COLLATION_NAME collationName FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [SOURCE]))[0];
    const sourceTables = await rows(source, `SELECT TABLE_NAME tableName,ENGINE engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME`, [SOURCE]);
    const sourceCountsBefore = await countSchemaRows(source, SOURCE, sourceTables.map(table => table.tableName));
    const sourceMeta = await schemaObjects(source, SOURCE);
    const sourceFks = makeForeignKeys(sourceMeta.foreignKeys);
    const [specialObjects] = await Promise.all([
      rows(source, `SELECT (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=?) triggers,(SELECT COUNT(*) FROM information_schema.VIEWS WHERE TABLE_SCHEMA=?) views,(SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=?) routines,(SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA=?) events`, [SOURCE, SOURCE, SOURCE, SOURCE]),
    ]);
    if (specialObjects[0].triggers || specialObjects[0].views || specialObjects[0].routines || specialObjects[0].events) throw new Error('Source has trigger/view/routine/event dependencies; refusing an incomplete schema clone.');
    if (!sourceTables.length || sourceTables.some(table => table.engine !== 'InnoDB')) throw new Error('Source schema has no tables or contains a non-InnoDB table; refusing clone.');

    stage = 'target database creation';
    if (!/^[A-Za-z0-9_]+$/.test(sourceSchema.charsetName) || !/^[A-Za-z0-9_]+$/.test(sourceSchema.collationName)) throw new Error('Source database character set metadata is unexpected.');
    await source.query(`CREATE DATABASE ${quoteId(TARGET)} CHARACTER SET ${sourceSchema.charsetName} COLLATE ${sourceSchema.collationName}`);
    targetConnection = await mysql.createConnection({ host: HOST, port: PORT, user: 'root', password: env.DB_PASSWORD, database: TARGET, connectTimeout: 5000, multipleStatements: false });
    const targetIdentity = (await rows(targetConnection, 'SELECT DATABASE() databaseName,@@hostname serverHostname,@@port serverPort,VERSION() mysqlVersion', []))[0];
    if (targetIdentity.databaseName !== TARGET || targetIdentity.serverHostname !== EXPECTED_SERVER || Number(targetIdentity.serverPort) !== PORT || targetIdentity.mysqlVersion !== '8.0.46') throw new Error('Target connection identity mismatch; stopped before creating target tables.');

    stage = 'empty table schema copy';
    for (const table of sourceTables) await targetConnection.query(`CREATE TABLE ${quoteId(TARGET)}.${quoteId(table.tableName)} LIKE ${quoteId(SOURCE)}.${quoteId(table.tableName)}`);
    stage = 'foreign-key copy';
    for (const fk of sourceFks) await targetConnection.query(foreignKeySql(fk));

    stage = 'schema consistency verification';
    const verified = await verifyTarget(source, targetConnection);
    const sourceCountsAfter = await countSchemaRows(source, SOURCE, sourceTables.map(table => table.tableName));
    if (stable(sourceCountsBefore) !== stable(sourceCountsAfter)) throw new Error('Source row counts changed during provisioning; stop for review before fixture creation.');

    stage = 'migration and RBAC metadata copy';
    for (const table of ['roles', 'permissions', 'role_permissions', 'migrations']) {
      await targetConnection.query(`INSERT INTO ${quoteId(TARGET)}.${quoteId(table)} SELECT * FROM ${quoteId(SOURCE)}.${quoteId(table)}`);
    }
    const callingMigrations = await rows(targetConnection, `SELECT name FROM ${quoteId(TARGET)}.${quoteId('migrations')} WHERE name IN (?,?,?) ORDER BY timestamp`, ['CallingSystemSchema1795761000000', 'CallingSystemPermissions1795761000001', 'CallingImportCommit1795761000002']);
    if (callingMigrations.length !== 3) throw new Error('Target clone does not contain all three Calling migration records.');

    stage = 'minimal test fixture creation';
    await targetConnection.beginTransaction();
    try {
      const roleRows = await rows(targetConnection, `SELECT id,code FROM ${quoteId(TARGET)}.${quoteId('roles')} WHERE LOWER(code) IN ('master_admin','super_admin','area_sales_manager','sales_executive')`);
      const roleIds = Object.fromEntries(roleRows.map(role => [String(role.code).toLowerCase(), String(role.id)]));
      for (const roleCode of ['master_admin', 'super_admin', 'area_sales_manager', 'sales_executive']) if (!roleIds[roleCode]) throw new Error(`Source RBAC baseline is missing ${roleCode} role.`);
      for (const roleCode of ['master_admin', 'super_admin', 'area_sales_manager', 'sales_executive', 'sales_executive_second', 'sales_executive_outside']) {
        const assignedRole = ['sales_executive_outside', 'sales_executive_second'].includes(roleCode) ? 'sales_executive' : roleCode;
        await targetConnection.query(`INSERT INTO ${quoteId(TARGET)}.${quoteId('users')} (id,email,password_hash,first_name,last_name,status) VALUES (?,?,?,?,?,?)`, [users[roleCode].id, users[roleCode].email, `fixture-only-${randomBytes(24).toString('hex')}`, 'Calling', `Fixture ${roleCode} ${runMarker}`, 'active']);
        await targetConnection.query(`INSERT INTO ${quoteId(TARGET)}.${quoteId('user_roles')} (id,user_id,role_id) VALUES (?,?,?)`, [randomUUID(), users[roleCode].id, roleIds[assignedRole]]);
      }
      await targetConnection.query(`INSERT INTO ${quoteId(TARGET)}.${quoteId('teams')} (id,name,manager_user_id) VALUES (?,?,?),(?,?,NULL)`, [teamIds.authorized, `Calling Authorized ${runMarker}`, users.area_sales_manager.id, teamIds.outside, `Calling Outside ${runMarker}`]);
      await targetConnection.query(`UPDATE ${quoteId(TARGET)}.${quoteId('users')} SET team_id=? WHERE id IN (?,?,?)`, [teamIds.authorized, users.area_sales_manager.id, users.sales_executive.id, users.sales_executive_second.id]);
      await targetConnection.query(`UPDATE ${quoteId(TARGET)}.${quoteId('users')} SET team_id=? WHERE id=?`, [teamIds.outside, users.sales_executive_outside.id]);
      await targetConnection.query(`INSERT INTO ${quoteId(TARGET)}.${quoteId('customers')} (id,business_id,full_name,mobile,created_by_user_id) VALUES (?,?,?,?,?)`, [customerId, fixtureBusinessId, 'Calling Disposable Fixture Customer', customerMobile, users.master_admin.id]);
      await targetConnection.commit();
    } catch (error) {
      await targetConnection.rollback();
      throw error;
    }

    stage = 'dedicated test account connection verification';
    const accountConnection = await mysql.createConnection({ host: HOST, port: PORT, user: TEST_USER, password, database: TARGET, connectTimeout: 5000, multipleStatements: false });
    const accountIdentity = (await rows(accountConnection, 'SELECT DATABASE() databaseName,@@hostname serverHostname,@@port serverPort,VERSION() mysqlVersion', []))[0];
    if (accountIdentity.databaseName !== TARGET || accountIdentity.serverHostname !== EXPECTED_SERVER || Number(accountIdentity.serverPort) !== PORT || accountIdentity.mysqlVersion !== '8.0.46') throw new Error('Dedicated test account did not connect to the exact verified disposable clone.');
    await accountConnection.end();

    const fixtureCounts = {};
    for (const table of ['roles', 'users', 'user_roles', 'customers']) {
      const count = await rows(targetConnection, `SELECT COUNT(*) count FROM ${quoteId(TARGET)}.${quoteId(table)}`, []);
      fixtureCounts[table] = Number(count[0].count);
    }
    console.log(JSON.stringify({
      status: 'CLONE_READY_FOR_REVIEW',
      source: `${HOST}:${PORT}/${SOURCE}`,
      target: `${HOST}:${PORT}/${TARGET}`,
      server: identity.serverHostname,
      mysqlVersion: identity.mysqlVersion,
      sourceDataWritesIssued: 0,
      sourceRowsCopied: 0,
      sourceRowCountsUnchanged: true,
      schema: verified,
      testAccount: TEST_USER,
      testAccountGrants: grantText.map(grant => String(grant).replace(/ TO .+$/, ' TO [dedicated clone account]')),
      fixtures: { marker: runMarker, syntheticUsers: Object.keys(users).length, authorizedTeamId: teamIds.authorized, outsideTeamId: teamIds.outside, customerId, businessId: fixtureBusinessId, rowsByTable: fixtureCounts },
      testPasswordPrinted: false,
      migrationsExecuted: false,
      testsExecuted: false,
    }));
  } catch (error) {
    console.error(`CLONE_PROVISIONING_STOPPED stage=${stage} code=${error.code || error.name}`);
    process.exitCode = 1;
  } finally {
    if (targetConnection) await targetConnection.end();
    await source.end();
  }
}

main().catch(error => { console.error(`CLONE_PROVISIONING_STOPPED code=${error.code || error.name}`); process.exitCode = 1; });
