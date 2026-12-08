require('dotenv').config();
require('ts-node/register/transpile-only');
const { requireDisposableCloneTarget, requireDisposableClonePassword } = require('./integration-db.guard.ts');

// Set the guard and exact approved target before loading the application/DataSource.
const target = requireDisposableCloneTarget();
const password = requireDisposableClonePassword();
if (target.database !== 'kuvik_calling_disposable_test') throw new Error('E2E runner only allows kuvik_calling_disposable_test');
process.env.NODE_ENV = 'test';
process.env.CALLING_DISPOSABLE_CLONE_TARGET = JSON.stringify(target);
process.env.DB_HOST = target.host;
process.env.DB_PORT = String(target.port);
process.env.DB_NAME = target.database;
process.env.DB_USER = target.user;
process.env.DB_PASSWORD = password;
process.env.CALLING_DISPOSABLE_CLONE_VERIFIED = '1';

const crypto = require('node:crypto');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');
const ExcelJS = require('exceljs-hardened');
const { env } = require('../config/env');
const { AppDataSource } = require('../config/data-source');
const { app } = require('../app');
const { Customer } = require('../entities/crm.entities');
const { BusinessIdSequence } = require('../entities/work-finance.entities');

const EXPECTED_DB = 'kuvik_calling_disposable_test';
const marker = `E2E-${crypto.randomUUID()}`;
const callingTables = [
  'calling_campaigns', 'calling_campaign_teams', 'calling_campaign_admins',
  'calling_import_batches', 'calling_import_rows', 'calling_campaign_customers',
  'calling_assignments', 'calling_attempts', 'calling_employee_progress',
];
const result = { status: 'RUNNING', marker, checks: [], temporaryRecordCounts: {} };
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const count = async table => Number((await AppDataSource.query(`SELECT COUNT(*) AS n FROM \`${table}\``))[0].n);
const snapshot = async () => {
  const counts = {};
  for (const table of [...callingTables, 'customers', 'leads', 'audit_logs']) counts[table] = await count(table);
  return counts;
};
const tokenFor = id => jwt.sign({ sub: id }, env.JWT_ACCESS_SECRET, { expiresIn: '10m' });
let server;
let campaignId;
let batchId;
let createdCustomerId;
let campaignCustomerIds = [];
let assignmentId;
let sequenceBefore;
let sequenceExisted = false;
let baseline;
let testEmployee;
let secondTestEmployee;
let fixtureCustomerId;
let createdSuperAdminUserId;

async function request(path, options = {}, token) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
    ...options,
    headers: { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('json') ? await response.json() : await response.text();
  return { response, payload };
}

async function expectSuccess(path, options, token, status = 200) {
  const { response, payload } = await request(path, options, token);
  assert(response.status === status, `${options?.method || 'GET'} ${path} returned ${response.status}: ${payload?.message || String(payload).slice(0, 240)}`);
  result.checks.push({ endpoint: path, status: response.status, passed: true });
  return payload?.data;
}

async function main() {
  await AppDataSource.initialize();
  try {
  const identity = (await AppDataSource.query('SELECT DATABASE() AS databaseName, CURRENT_USER() AS currentUser, @@hostname AS hostname, @@port AS port, VERSION() AS mysqlVersion'))[0];
  assert(identity.databaseName === EXPECTED_DB && AppDataSource.options.database === EXPECTED_DB, 'Refusing to test: database identity is not the exact approved disposable clone');
  assert(String(identity.currentUser).startsWith('calling_test_runner@'), 'Refusing to test: database account is not the dedicated runner account');
  assert(identity.hostname === 'DESKTOP-IHFGONL' && Number(identity.port) === 3306 && identity.mysqlVersion === '8.0.46', 'Refusing to test: MySQL server identity does not match the verified local disposable server');
  result.databaseIdentity = identity;
  const grants = (await AppDataSource.query('SHOW GRANTS')).map(row => String(Object.values(row)[0]));
  assert(grants.every(line => line.includes('USAGE ON *.*') || line.includes(`\`${EXPECTED_DB}\`.*`)), 'Refusing to test: database user has grants outside the disposable clone');
  const migrationRows = await AppDataSource.query('SELECT name FROM migrations WHERE name IN (?,?,?)', [
    'CallingSystemSchema1795761000000', 'CallingSystemPermissions1795761000001', 'CallingImportCommit1795761000002',
  ]);
  assert(migrationRows.length === 3, 'Refusing to test: Calling schema migrations are not already present on the disposable clone');

  baseline = await snapshot();
  sequenceBefore = await AppDataSource.getRepository(BusinessIdSequence).findOneBy({ scope: 'customer' });
  sequenceExisted = Boolean(sequenceBefore);
  assert(baseline.calling_campaigns === 1 && baseline.calling_campaign_teams === 0 && baseline.calling_campaign_admins === 0 && baseline.calling_import_batches === 0 && baseline.calling_import_rows === 0 && baseline.calling_campaign_customers === 21 && baseline.calling_assignments === 21 && baseline.calling_attempts === 18 && baseline.calling_employee_progress === 0 && baseline.leads === 0, 'Refusing to test: seeded disposable Calling baseline does not match the approved demo dataset');
  assert(baseline.customers === 22 && baseline.audit_logs === 40, 'Refusing to test: disposable clone baseline fixture counts changed');
  const fixtureCustomer = await AppDataSource.getRepository(Customer).findOne({ select: ['id', 'businessId', 'fullName', 'mobile'], where: { fullName: 'Calling Disposable Fixture Customer' } });
  assert(fixtureCustomer?.businessId?.startsWith('CD-'), 'Refusing to test: baseline Customer is not the expected synthetic fixture');
  fixtureCustomerId = fixtureCustomer.id;
  const superAdminRole = (await AppDataSource.query("SELECT id FROM roles WHERE LOWER(code)='super_admin' AND status='active' LIMIT 1"))[0];
  assert(superAdminRole, 'Disposable fixture requires the existing active super_admin role');
  let superAdmin = (await AppDataSource.query(
    `SELECT user.id AS id, user.team_id AS teamId, role.code AS roleCode
     FROM users user INNER JOIN user_roles membership ON membership.user_id=user.id
     INNER JOIN roles role ON role.id=membership.role_id
     WHERE user.status='active' AND user.deleted_at IS NULL AND LOWER(role.code)='super_admin' LIMIT 1`,
  ))[0];
  if (!superAdmin) {
    createdSuperAdminUserId = crypto.randomUUID();
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(require('../entities/access.entities').User).save({ id: createdSuperAdminUserId, email: `calling-api-superadmin-${createdSuperAdminUserId}@example.invalid`, passwordHash: `browser-e2e-only-${crypto.randomUUID()}`, firstName: 'Synthetic Calling', lastName: 'Super Admin', status: 'active' });
      await manager.getRepository(require('../entities/access.entities').UserRole).save({ userId: createdSuperAdminUserId, roleId: superAdminRole.id });
    });
    superAdmin = { id: createdSuperAdminUserId, teamId: null, roleCode: 'super_admin' };
  }
  const users = await AppDataSource.query(
    `SELECT user.id AS id, user.team_id AS teamId, role.code AS roleCode
     FROM users user INNER JOIN user_roles membership ON membership.user_id=user.id
     INNER JOIN roles role ON role.id=membership.role_id
     WHERE user.status='active' AND user.deleted_at IS NULL AND role.status='active'`,
  );
  const master = users.find(user => String(user.roleCode).toLowerCase() === 'master_admin');
  const asm = users.find(user => String(user.roleCode).toLowerCase() === 'area_sales_manager');
  const demoEmployees = users.filter(user => String(user.roleCode).toLowerCase() === 'sales_executive' && user.teamId);
  testEmployee = demoEmployees[0];
  secondTestEmployee = demoEmployees.find(user => user.id !== testEmployee?.id && user.teamId === testEmployee?.teamId);
  assert(master && superAdmin && asm && demoEmployees.length === 3 && secondTestEmployee, 'Disposable fixtures must include Master Admin, Super Admin, ASM and three employees, including two employees in one team');
  const masterToken = tokenFor(master.id);
  const superToken = tokenFor(superAdmin.id);
  const employeeToken = tokenFor(testEmployee.id);
  const asmToken = tokenFor(asm.id);
  const employeeTokens = new Map(demoEmployees.map(employee => [employee.id, tokenFor(employee.id)]));

  server = await new Promise(resolve => {
    const httpServer = app.listen(0, '127.0.0.1', () => resolve(httpServer));
  });
  await expectSuccess('/calling/callbacks', undefined, masterToken);
  const superCampaignsInitial = await expectSuccess('/calling/campaigns', undefined, superToken);
  const demoCampaign = (await AppDataSource.query("SELECT id,code FROM calling_campaigns WHERE code='DEMO-CALLING-SYNTHETIC-01'"))[0];
  assert(demoCampaign, 'Seeded DEMO campaign is missing');
  const masterCampaigns = await expectSuccess('/calling/campaigns', undefined, masterToken);
  assert(masterCampaigns.some(campaign => campaign.id === demoCampaign.id), 'Master Admin cannot see the organization-wide DEMO campaign');
  assert(superCampaignsInitial.some(campaign => campaign.id === demoCampaign.id), 'Super Admin cannot see the organization-wide DEMO campaign');
  assert(JSON.stringify(masterCampaigns.map(item => item.id).sort()) === JSON.stringify(superCampaignsInitial.map(item => item.id).sort()), 'Master Admin and Super Admin campaign scopes differ');
  result.checks.push({ feature: 'Master Admin and Super Admin organization-wide campaign visibility', passed: true });
  const asmCampaigns = await expectSuccess('/calling/campaigns', undefined, asmToken);
  assert(!asmCampaigns.some(campaign => campaign.id === demoCampaign.id), 'ASM without a campaign team mapping can see the organization-wide campaign');
  const superDashboard = await expectSuccess(`/calling/reports/team-dashboard?campaignId=${demoCampaign.id}`, undefined, superToken);
  const asmDashboard = await expectSuccess('/calling/reports/team-dashboard', undefined, asmToken);
  assert(superDashboard.summary.totalImportedCustomers === 21 && superDashboard.employees.length === 3, 'Super Admin dashboard is not organization-wide');
  assert(JSON.stringify(superDashboard.summary) === JSON.stringify((await expectSuccess(`/calling/reports/team-dashboard?campaignId=${demoCampaign.id}`, undefined, masterToken)).summary), 'Master Admin and Super Admin dashboard values differ');
  assert(!asmDashboard.campaigns.some(campaign => campaign.id === demoCampaign.id), 'ASM dashboard escaped its assigned campaign/team scope');
  result.checks.push({ feature: 'ASM campaign/team scope isolation', passed: true });
  const masterDashboard = await expectSuccess(`/calling/reports/team-dashboard?campaignId=${demoCampaign.id}`, undefined, masterToken);
  const expectedUpcomingCallbacks = Number((await AppDataSource.query("SELECT COUNT(DISTINCT attempt.id) AS count FROM calling_attempts attempt INNER JOIN calling_campaign_customers customer ON customer.id=attempt.campaign_customer_id WHERE customer.campaign_id=? AND attempt.result_saved_at IS NOT NULL AND attempt.interest_status='CALLBACK_REQUIRED' AND attempt.callback_at>=NOW(6)", [demoCampaign.id]))[0].count);
  assert(masterDashboard.summary.totalImportedCustomers === 21 && masterDashboard.summary.totalAssignedCustomers === 21 && masterDashboard.summary.totalCallsRecorded === 18 && masterDashboard.summary.connectedCalls === 12 && masterDashboard.summary.interestedCustomers === 3 && masterDashboard.summary.notInterestedCustomers === 3 && masterDashboard.summary.pendingCalls === 3 && masterDashboard.summary.upcomingCallbacks === expectedUpcomingCallbacks, 'Master Admin DEMO campaign KPI totals are incorrect');
  const expectedCallbacksByEmployee = new Map((await AppDataSource.query("SELECT assignment.employee_id AS employeeId, COUNT(DISTINCT attempt.id) AS count FROM calling_attempts attempt INNER JOIN calling_campaign_customers customer ON customer.id=attempt.campaign_customer_id INNER JOIN calling_assignments assignment ON assignment.id=attempt.assignment_id AND assignment.ended_at IS NULL WHERE customer.campaign_id=? AND attempt.result_saved_at IS NOT NULL AND attempt.interest_status='CALLBACK_REQUIRED' AND attempt.callback_at>=NOW(6) GROUP BY assignment.employee_id", [demoCampaign.id])).map(row => [String(row.employeeId), Number(row.count)]));
  assert(masterDashboard.employees.length === 3 && masterDashboard.employees.every(row => row.assignedCustomers === 7 && row.callsCompleted === 6 && row.pendingCalls === 1 && row.callbackCount === (expectedCallbacksByEmployee.get(row.employeeId) ?? 0)), 'Employee leaderboard is missing or not evenly distributed');
  result.checks.push({ feature: 'Seeded DEMO KPIs and employee leaderboard', passed: true });
  const employeeCampaigns = await expectSuccess('/calling/campaigns', undefined, employeeToken);
  assert(employeeCampaigns.some(campaign => campaign.id === demoCampaign.id), 'Assigned Sales Employee cannot see their campaign');
  for (const employee of demoEmployees) {
    const queue = await expectSuccess('/calling/queue', undefined, employeeTokens.get(employee.id));
    const ownedCustomers = await AppDataSource.query("SELECT c.full_name AS fullName FROM calling_campaign_customers cc JOIN calling_assignments a ON a.campaign_customer_id=cc.id AND a.ended_at IS NULL JOIN customers c ON c.id=cc.customer_id WHERE cc.campaign_id=? AND a.employee_id=? AND NOT EXISTS (SELECT 1 FROM calling_attempts cb WHERE cb.campaign_customer_id=cc.id AND cb.employee_id=a.employee_id AND cb.interest_status='CALLBACK_REQUIRED' AND cb.callback_at>NOW(6)) AND NOT EXISTS (SELECT 1 FROM calling_attempts ca WHERE ca.campaign_customer_id=cc.id AND ca.employee_id=a.employee_id AND ca.result_saved_at IS NOT NULL AND NOT (ca.interest_status='CALLBACK_REQUIRED' AND ca.callback_at<=NOW(6)) AND NOT EXISTS (SELECT 1 FROM calling_attempts newer WHERE newer.campaign_customer_id=cc.id AND newer.employee_id=a.employee_id AND newer.result_saved_at IS NOT NULL AND newer.call_initiated_at>ca.call_initiated_at))", [demoCampaign.id, employee.id]);
    assert(queue.length === ownedCustomers.length && queue.every(item => ownedCustomers.some(row => row.fullName === item.customer.fullName)), `Employee queue is not isolated for ${employee.id}`);
    assert(queue[0].customer.fullName.startsWith('DEMO Calling Customer ') && queue[0].customer.mobile.startsWith('000'), 'Queue customer details do not contain the seeded synthetic customer');
  }
  const otherLink = (await AppDataSource.query('SELECT cc.id FROM calling_campaign_customers cc JOIN calling_assignments a ON a.campaign_customer_id=cc.id AND a.ended_at IS NULL WHERE cc.campaign_id=? AND a.employee_id<>? LIMIT 1', [demoCampaign.id, testEmployee.id]))[0];
  const crossEmployeeHistory = await request(`/calling/campaign-customers/${otherLink.id}/attempts`, {}, employeeToken);
  assert(crossEmployeeHistory.response.status === 200 && crossEmployeeHistory.payload.data.length === 0, 'Employee can see another employee call history');
  result.checks.push({ feature: 'Sales Employee queue, customer details and history ownership scope', passed: true });
  const reportFilter = `campaignId=${demoCampaign.id}&employeeId=${testEmployee.id}&from=2026-01-01&to=2026-12-31`;
  const filteredDashboard = await expectSuccess(`/calling/reports/team-dashboard?${reportFilter}`, undefined, superToken);
  assert(filteredDashboard.employees.length === 1 && filteredDashboard.employees[0].employeeId === testEmployee.id, 'Dashboard employee filter did not restrict the leaderboard');
  const seededExport = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/calling/reports/performance.xlsx?${reportFilter}`, { headers: { Authorization: `Bearer ${superToken}` } });
  assert(seededExport.status === 200 && (seededExport.headers.get('content-type') || '').includes('spreadsheetml'), 'Master Admin Calling performance Excel export failed');
  const exportedWorkbook = new ExcelJS.Workbook();
  await exportedWorkbook.xlsx.load(Buffer.from(await seededExport.arrayBuffer()));
  const exportedSheet = exportedWorkbook.getWorksheet('Calling Performance');
  assert(exportedSheet && exportedSheet.rowCount >= 19 && exportedSheet.getCell('A19').value === demoCampaign.id && exportedSheet.getCell('D19').value === testEmployee.id, 'Calling performance export does not match the selected dashboard campaign/employee/date filters');
  assert(Number(exportedSheet.getCell('B9').value) === filteredDashboard.summary.totalImportedCustomers && Number(exportedSheet.getCell('B10').value) === filteredDashboard.summary.totalAssignedCustomers && Number(exportedSheet.getCell('B11').value) === filteredDashboard.summary.totalCallsRecorded, 'Excel KPI totals do not match the dashboard response for the same filters');
  result.checks.push({ endpoint: '/calling/reports/performance.xlsx', status: seededExport.status, passed: true });
  const callingUi = fs.readFileSync(require('node:path').resolve(__dirname, '../../../frontend/src/pages/CallingPage.tsx'), 'utf8');
  assert(callingUi.includes('href={`tel:${item.customer.mobile}`}') && callingUi.includes('Open phone dialer'), 'Employee CALL NOW action does not open the native mobile dialer');
  result.checks.push({ feature: 'CALL NOW tel: link wiring', passed: true });
  const missingCustomerScope = await request('/calling/customers', {}, masterToken);
  assert(missingCustomerScope.response.status === 400, `Unscoped /calling/customers request returned ${missingCustomerScope.response.status}, expected 400`);
  result.checks.push({ endpoint: '/calling/customers', status: 400, passed: true, note: 'Campaign scope is required' });

  const campaignCode = marker.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30);
  const campaign = await expectSuccess('/calling/campaigns', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: campaignCode, name: `Disposable ${marker}`, loanType: 'Synthetic test', scopeType: 'ORGANIZATION' }),
  }, superToken, 201);
  campaignId = campaign.id;
  await expectSuccess(`/calling/campaigns/${campaignId}/teams`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ teamIds: [testEmployee.teamId] }),
  }, masterToken);
  const foreignTeam = (await AppDataSource.query(
    'SELECT id FROM teams WHERE deleted_at IS NULL AND id<>? AND (manager_user_id IS NULL OR manager_user_id<>?) LIMIT 1',
    [testEmployee.teamId, asm.id],
  ))[0];
  assert(foreignTeam, 'Disposable scope verification requires a team outside the ASM managed scope');
  await expectSuccess(`/calling/campaigns/${campaignId}/teams`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ teamIds: [testEmployee.teamId, foreignTeam.id] }),
  }, masterToken);
  const multiTeamAsmCampaigns = await expectSuccess('/calling/campaigns', undefined, asmToken);
  assert(!multiTeamAsmCampaigns.some(item => item.id === campaignId), 'ASM can see a campaign mapped to a team outside their scope');
  const multiTeamCustomerList = await request(`/calling/campaigns/${campaignId}/customers`, undefined, asmToken);
  assert(multiTeamCustomerList.response.status === 403, `ASM customer list returned ${multiTeamCustomerList.response.status} for a cross-team campaign`);
  await expectSuccess(`/calling/campaigns/${campaignId}/teams`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ teamIds: [testEmployee.teamId] }),
  }, masterToken);
  result.checks.push({ feature: 'ASM cannot view or assign campaign customers across an out-of-scope campaign team', passed: true });
  await expectSuccess(`/calling/campaigns/${campaignId}/status`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'ACTIVE' }),
  }, masterToken);
  await expectSuccess(`/calling/campaigns/${campaignId}/customers`, undefined, masterToken);
  await expectSuccess(`/calling/customers?campaignId=${campaignId}`, undefined, masterToken);
  const employees = await expectSuccess(`/calling/campaigns/${campaignId}/assignable-employees`, undefined, masterToken);
  assert(employees.some(employee => employee.id === testEmployee.id && employee.teamId === testEmployee.teamId), 'Assignable employee is missing from the authorized organization/team list');
  const scopedAsmCampaigns = await expectSuccess('/calling/campaigns', undefined, asmToken);
  assert(scopedAsmCampaigns.some(item => item.id === campaignId), 'Team-managing ASM cannot see its authorized campaign');
  result.checks.push({ feature: 'ASM managed-team campaign visibility', passed: true });
  const teamById = new Map((await AppDataSource.query('SELECT id,name FROM teams WHERE deleted_at IS NULL')).map(team => [team.id, team.name]));
  assert(employees.every(employee => !employee.teamId || teamById.has(employee.teamId)), 'Assignable employee includes an invalid or missing team association');
  result.employeeDirectory = { activeAssignableCount: employees.length, returnedTeamNames: employees.filter(employee => employee.teamId).length };

  const unusedMobile = `9${String(crypto.randomInt(100000000, 999999999))}`;
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Customers');
  worksheet.addRow(['Name', 'Mobile', 'Email']);
  worksheet.addRow([`Synthetic new ${marker}`, unusedMobile, `${marker.toLowerCase()}@example.invalid`]);
  worksheet.addRow([`Existing clone fixture ${marker}`, fixtureCustomer.mobile, '']);
  worksheet.addRow([`Duplicate row ${marker}`, unusedMobile, '']);
  worksheet.addRow([`Invalid row ${marker}`, '123', '']);
  worksheet.mergeCells('D1:E1');
  worksheet.dataValidations.add('B2:B5', { type: 'whole', operator: 'greaterThan', formulae: [0] });
  worksheet.addConditionalFormatting({ ref: 'B2:B5', rules: [{ type: 'expression', formulae: ['B2<>""'], style: { font: { bold: true } } }] });
  worksheet.pageSetup.printArea = 'A1:E5';
  const xlsx = Buffer.from(await workbook.xlsx.writeBuffer());
  const form = new FormData();
  form.append('file', new Blob([xlsx], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'calling-e2e.xlsx');
  form.append('campaignId', campaignId);
  form.append('idempotencyKey', crypto.randomUUID());
  const staged = await expectSuccess('/calling/imports', { method: 'POST', body: form }, superToken, 201);
  batchId = staged.batch.id;
  assert(staged.headers.headers.includes('Mobile'), 'XLSX header parsing did not return Mobile');
  const preview = await expectSuccess(`/calling/campaigns/${campaignId}/imports/${batchId}/preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapping: { fullName: 'Name', mobile: 'Mobile', email: 'Email' }, reuseExisting: true }),
  }, superToken);
  assert(preview.rows.some(row => row.status === 'MATCHED' && row.existingCustomerId === fixtureCustomer.id), 'Verified mobile match was not identified as an existing Customer');
  assert(preview.rows.some(row => row.status === 'DUPLICATE') && preview.rows.some(row => row.status === 'INVALID'), 'Duplicate and invalid CSV rows were not classified separately');
  assert(preview.summary.validRows === 2 && preview.summary.matchedRows === 1 && preview.summary.duplicateRows === 1 && preview.summary.invalidRows === 1, 'Preview row counters are unexpected');
  const committed = await expectSuccess(`/calling/campaigns/${campaignId}/imports/${batchId}/commit`, { method: 'POST' }, superToken, 201);
  assert(committed.createdRows === 1 && committed.reusedRows === 1 && committed.importedRows === 2 && committed.skippedRows === 2, 'Commit counters are inaccurate');
  result.checks.push({ feature: 'Super Admin full-access XLSX upload, preview, validation and commit', passed: true });
  const persistedRows = await AppDataSource.query('SELECT `row_number` AS rowIndex,customer_id AS customerId,payload_purged_at AS purgedAt FROM calling_import_rows WHERE batch_id=? ORDER BY `row_number`', [batchId]);
  assert(persistedRows.length === 4 && persistedRows.every(row => row.purgedAt) && persistedRows[0].customerId, 'Committed import rows were not retained with PII payload purged');
  createdCustomerId = persistedRows.find(row => row.customerId && row.customerId !== fixtureCustomerId)?.customerId;
  assert(createdCustomerId, 'The import did not create the expected new synthetic Customer');
  const csvForm = new FormData();
  csvForm.append('file', new Blob([Buffer.from(`Customer Name,Mobile Number\nExisting Customer ${marker},${fixtureCustomer.mobile}\n`, 'utf8')], { type: 'text/csv' }), 'calling-e2e.csv');
  csvForm.append('campaignId', campaignId);
  csvForm.append('idempotencyKey', crypto.randomUUID());
  const csvStaged = await expectSuccess('/calling/imports', { method: 'POST', body: csvForm }, masterToken, 201);
  const csvBatchId = csvStaged.batch.id;
  const csvPreview = await expectSuccess(`/calling/campaigns/${campaignId}/imports/${csvBatchId}/preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapping: { fullName: 'Customer Name', mobile: 'Mobile Number' }, reuseExisting: true }),
  }, masterToken);
  assert(csvPreview.rows.length === 1 && csvPreview.rows[0].status === 'MATCHED' && csvPreview.rows[0].existingCustomerId === fixtureCustomer.id, 'CSV upload did not match the existing synthetic Customer');
  const csvCommit = await expectSuccess(`/calling/campaigns/${campaignId}/imports/${csvBatchId}/commit`, { method: 'POST' }, masterToken, 201);
  assert(csvCommit.importedRows === 1 && csvCommit.reusedRows === 1 && csvCommit.createdRows === 0, 'CSV commit did not reuse the existing Customer safely');
  result.checks.push({ feature: 'Master Admin full-access CSV upload, preview, existing-customer match and commit', passed: true });
  const campaignCustomers = await expectSuccess(`/calling/campaigns/${campaignId}/customers`, undefined, masterToken);
  const scopedCustomerAlias = await expectSuccess(`/calling/customers?campaignId=${campaignId}`, undefined, masterToken);
  assert(scopedCustomerAlias.length === campaignCustomers.length, 'Campaign-scoped /calling/customers compatibility route returned inconsistent data');
  campaignCustomerIds = campaignCustomers.map(row => row.campaignCustomerId);
  assert(campaignCustomers.length === 2 && campaignCustomers.every(row => !row.activeAssignment), 'Committed Customers did not appear in the unassigned queue');
  const newRow = campaignCustomers.find(row => row.customer.id === createdCustomerId);
  assert(newRow, 'New synthetic Customer was not linked to the campaign');
  const demoLinkId = (await AppDataSource.query('SELECT id FROM calling_campaign_customers WHERE campaign_id=? LIMIT 1', [demoCampaign.id]))[0].id;
  const forbiddenEmployeeWrite = await request(`/calling/campaigns/${demoCampaign.id}/assignments`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ campaignCustomerIds: [demoLinkId], employeeId: testEmployee.id, reason: `Unauthorized scope ${marker}` }),
  }, employeeToken);
  assert(forbiddenEmployeeWrite.response.status === 403, 'Employee assigned customer records through the manager API');
  result.checks.push({ endpoint: `/calling/campaigns/${demoCampaign.id}/assignments`, status: 403, passed: true, note: 'Employee assignment write is denied' });
  const assignments = await expectSuccess(`/calling/campaigns/${campaignId}/assignments`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ campaignCustomerIds: [newRow.campaignCustomerId], employeeId: testEmployee.id, reason: `Disposable E2E ${marker}` }),
  }, superToken, 201);
  result.checks.push({ feature: 'Super Admin full-access customer assignment', passed: true });
  assignmentId = assignments[0].id;
  const afterAssignment = await expectSuccess(`/calling/campaigns/${campaignId}/customers`, undefined, masterToken);
  assert(afterAssignment.find(row => row.campaignCustomerId === newRow.campaignCustomerId)?.activeAssignment?.employeeId === testEmployee.id, 'Customer assignment was not persisted');
  const otherUnassignedRow = afterAssignment.find(row => row.campaignCustomerId !== newRow.campaignCustomerId && !row.activeAssignment);
  assert(otherUnassignedRow, 'Expected a second unassigned synthetic campaign customer for atomic batch validation');
  const mixedBatchFailure = await request(`/calling/campaigns/${campaignId}/assignments`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ campaignCustomerIds: [newRow.campaignCustomerId, otherUnassignedRow.campaignCustomerId], employeeId: testEmployee.id, reason: `Atomic batch validation ${marker}` }),
  }, superToken);
  assert(mixedBatchFailure.response.status === 409, `Mixed batch with an already assigned customer returned ${mixedBatchFailure.response.status}, expected 409`);
  const afterMixedBatchFailure = await expectSuccess(`/calling/campaigns/${campaignId}/customers`, undefined, masterToken);
  assert(afterMixedBatchFailure.find(row => row.campaignCustomerId === newRow.campaignCustomerId)?.activeAssignment?.employeeId === testEmployee.id && !afterMixedBatchFailure.find(row => row.campaignCustomerId === otherUnassignedRow.campaignCustomerId)?.activeAssignment, 'Rejected mixed assignment batch partially changed customer ownership');
  result.checks.push({ feature: 'Bulk assignment conflict fails atomically without partial ownership changes', passed: true });
  const progressPath = `/calling/campaigns/${campaignId}/progress/me`;
  const paused = await expectSuccess(`${progressPath}/pause`, { method: 'POST' }, employeeToken);
  assert(Boolean(paused.pausedAt), 'Pause did not persist calling progress');
  const queueWhilePaused = await expectSuccess('/calling/queue', undefined, employeeToken);
  assert(queueWhilePaused.some(item => item.assignmentId === assignmentId), 'Pause unexpectedly removed employee queue items');
  const resumed = await expectSuccess(`${progressPath}/resume`, { method: 'POST' }, employeeToken);
  assert(!resumed.pausedAt, 'Resume did not clear the paused state');
  result.checks.push({ feature: 'Employee pause/resume progress', passed: true });
  const reassignedRows = await expectSuccess(`/calling/assignments/${assignmentId}/reassign`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId: secondTestEmployee.id, reason: `Disposable reassignment ${marker}` }),
  }, asmToken, 201);
  assignmentId = reassignedRows.id;
  const firstEmployeeQueue = await expectSuccess('/calling/queue', undefined, employeeToken);
  const secondEmployeeQueue = await expectSuccess('/calling/queue', undefined, tokenFor(secondTestEmployee.id));
  assert(!firstEmployeeQueue.some(item => item.campaignCustomerId === newRow.campaignCustomerId) && secondEmployeeQueue.some(item => item.assignmentId === assignmentId && item.campaignCustomerId === newRow.campaignCustomerId), 'Reassignment did not transfer queue ownership between employees');
  result.checks.push({ feature: 'ASM reassignment and employee queue ownership transfer', passed: true });
  const employeeQueue = await expectSuccess('/calling/queue', undefined, employeeToken);
  assert(!employeeQueue.some(item => item.campaignCustomerId === newRow.campaignCustomerId), 'Previous employee retained reassigned queue item');
  const attempt = await expectSuccess(`/calling/assignments/${assignmentId}/attempts`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ submissionKey: crypto.randomUUID() }),
  }, tokenFor(secondTestEmployee.id), 201);
  const callbackAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const attemptResult = { connectionResult: 'CONNECTED', interestStatus: 'CALLBACK_REQUIRED', callbackAt, remarks: `Synthetic callback ${marker}` };
  await expectSuccess(`/calling/attempts/${attempt.id}/result`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(attemptResult),
  }, tokenFor(secondTestEmployee.id));
  const immutableRetry = await request(`/calling/attempts/${attempt.id}/result`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(attemptResult),
  }, tokenFor(secondTestEmployee.id));
  assert(immutableRetry.response.status === 409, `Call-result immutability returned ${immutableRetry.response.status}, expected 409`);
  result.checks.push({ endpoint: `/calling/attempts/${attempt.id}/result`, status: 409, passed: true, note: 'Outcome remains immutable after saving' });
  const upcomingCallbacks = await expectSuccess('/calling/callbacks?status=upcoming', undefined, masterToken);
  assert(upcomingCallbacks.some(item => item.id === attempt.id && item.callbackStatus === 'upcoming' && item.remarks === attemptResult.remarks), 'Upcoming callback query did not return the scheduled synthetic callback');
  await AppDataSource.query('UPDATE calling_attempts SET callback_at=DATE_SUB(NOW(6), INTERVAL 2 MINUTE) WHERE id=?', [attempt.id]);
  const overdueCallbacks = await expectSuccess('/calling/callbacks?status=overdue', undefined, masterToken);
  assert(overdueCallbacks.some(item => item.id === attempt.id && item.callbackStatus === 'overdue'), 'Overdue callback query did not identify the expired callback');
  const callbackFollowup = await expectSuccess(`/calling/assignments/${assignmentId}/attempts`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ submissionKey: crypto.randomUUID() }),
  }, tokenFor(secondTestEmployee.id), 201);
  const callbackFollowupResult = { connectionResult: 'CONNECTED', interestStatus: 'NOT_INTERESTED', remarks: `Completed callback ${marker}` };
  await expectSuccess(`/calling/attempts/${callbackFollowup.id}/result`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(callbackFollowupResult),
  }, tokenFor(secondTestEmployee.id));
  const completedCallbacks = await expectSuccess('/calling/callbacks?status=completed', undefined, masterToken);
  assert(completedCallbacks.some(item => item.id === attempt.id && item.callbackStatus === 'completed' && item.followup?.id === callbackFollowup.id), 'Completed callback query did not include its completed follow-up outcome');
  const callbacks = await expectSuccess('/calling/callbacks?status=all', undefined, masterToken);
  assert(callbacks.some(item => item.id === attempt.id && item.callbackStatus === 'completed'), 'All-callback view omitted completed callback history');
  result.checks.push({ feature: 'Callback Required, upcoming, overdue, and completed callbacks', passed: true });
  const superCallbacks = await expectSuccess('/calling/callbacks?status=all', undefined, superToken);
  assert(superCallbacks.some(item => item.id === attempt.id && item.callbackStatus === 'completed'), 'Super Admin cannot view organization-wide callback history');
  const callHistory = await expectSuccess(`/calling/campaign-customers/${newRow.campaignCustomerId}/attempts`, undefined, masterToken);
  assert(callHistory.some(item => item.id === attempt.id), 'Campaign customer call history did not return the saved attempt');
  const tempDashboard = await expectSuccess(`/calling/reports/team-dashboard?campaignId=${campaignId}`, undefined, masterToken);
  assert(tempDashboard.summary.totalImportedCustomers === 2 && tempDashboard.summary.totalAssignedCustomers === 1 && tempDashboard.summary.totalCallsRecorded === 2 && tempDashboard.summary.pendingCalls === 0 && tempDashboard.summary.upcomingCallbacks === 0, 'Post-call report did not reflect import, assignment, pending and callback counts');
  result.checks.push({ feature: 'Post-call KPI and history update', passed: true });
  const leadCountAfter = await count('leads');
  assert(leadCountAfter === baseline.leads, 'Import unexpectedly created or changed Leads');
  result.checks.push({ feature: 'import commit/reuse/duplicate/invalid/purge/unassigned/assignment/employee queue/callback/history/immutable outcome', passed: true });
  result.importCounts = { preview: preview.summary, commit: { importedRows: committed.importedRows, createdRows: committed.createdRows, reusedRows: committed.reusedRows, skippedRows: committed.skippedRows } };
} finally {
  try {
    if (AppDataSource.isInitialized && baseline && (campaignId || batchId || createdCustomerId)) {
      // Derive child IDs from this run's unique campaign/batch to clean safely even if an assertion fails mid-flow.
      await AppDataSource.transaction(async manager => {
        const runLinks = campaignId ? await manager.query('SELECT id,customer_id FROM calling_campaign_customers WHERE campaign_id=?', [campaignId]) : [];
        const linkIds = runLinks.map(row => row.id);
        const runAttempts = linkIds.length ? await manager.query('SELECT id FROM calling_attempts WHERE campaign_customer_id IN (?)', [linkIds]) : [];
        const runAssignments = linkIds.length ? await manager.query('SELECT id FROM calling_assignments WHERE campaign_customer_id IN (?)', [linkIds]) : [];
        const runBatches = campaignId ? await manager.query('SELECT id FROM calling_import_batches WHERE campaign_id=?', [campaignId]) : [];
        const runBatchIds = runBatches.map(row => row.id);
        const runCustomers = runBatchIds.length ? await manager.query('SELECT DISTINCT customer_id FROM calling_import_rows WHERE batch_id IN (?) AND customer_id IS NOT NULL AND customer_id<>?', [runBatchIds, fixtureCustomerId]) : [];
        if (runAttempts.length) await manager.query('DELETE FROM audit_logs WHERE module=\'calling\' AND entity_id IN (?)', [runAttempts.map(row => row.id)]);
        if (runAssignments.length) await manager.query('DELETE FROM audit_logs WHERE module=\'calling\' AND entity_id IN (?)', [runAssignments.map(row => row.id)]);
        if (linkIds.length) {
          await manager.query('DELETE FROM calling_attempts WHERE campaign_customer_id IN (?)', [linkIds]);
          await manager.query('DELETE FROM calling_assignments WHERE campaign_customer_id IN (?)', [linkIds]);
          const runProgress = await manager.query('SELECT id FROM calling_employee_progress WHERE campaign_id=?', [campaignId]);
          if (runProgress.length) await manager.query('DELETE FROM audit_logs WHERE module=\'calling\' AND entity_type=\'CallingEmployeeProgress\' AND entity_id IN (?)', [runProgress.map(row => row.id)]);
          await manager.query('DELETE FROM calling_employee_progress WHERE campaign_id=?', [campaignId]);
          await manager.query('DELETE FROM calling_campaign_customers WHERE id IN (?)', [linkIds]);
        }
        if (runBatchIds.length) {
          await manager.query('DELETE FROM audit_logs WHERE module=\'calling\' AND entity_id IN (?)', [runBatchIds]);
          await manager.query('DELETE FROM calling_import_rows WHERE batch_id IN (?)', [runBatchIds]);
          await manager.query('DELETE FROM calling_import_batches WHERE id IN (?)', [runBatchIds]);
        }
        if (campaignId) {
          await manager.query('DELETE FROM audit_logs WHERE module=\'calling\' AND entity_id=?', [campaignId]);
          await manager.query('DELETE FROM calling_campaign_teams WHERE campaign_id=?', [campaignId]);
          await manager.query('DELETE FROM calling_campaigns WHERE id=?', [campaignId]);
        }
        for (const customer of runCustomers) {
          await manager.query('DELETE FROM audit_logs WHERE module=\'customers\' AND entity_id=?', [customer.customer_id]);
          await manager.query('DELETE FROM customers WHERE id=?', [customer.customer_id]);
        }
        if (sequenceExisted && sequenceBefore) await manager.getRepository(BusinessIdSequence).save(sequenceBefore);
        else await manager.query("DELETE FROM business_id_sequences WHERE scope='customer'");
      });
    }
  } finally {
    if (createdSuperAdminUserId && AppDataSource.isInitialized) {
      await AppDataSource.transaction(async manager => {
        await manager.query('DELETE FROM user_roles WHERE user_id=?', [createdSuperAdminUserId]);
        await manager.query('DELETE FROM users WHERE id=? AND email=?', [createdSuperAdminUserId, `calling-api-superadmin-${createdSuperAdminUserId}@example.invalid`]);
      });
      createdSuperAdminUserId = undefined;
    }
    if (server) await new Promise(resolve => server.close(resolve));
    if (AppDataSource.isInitialized) {
      result.temporaryRecordCounts.afterCleanup = await snapshot();
      if (baseline) {
        for (const table of [...callingTables, 'customers', 'leads', 'audit_logs']) {
          assert(result.temporaryRecordCounts.afterCleanup[table] === baseline[table], `Cleanup did not restore the ${table} baseline count`);
        }
      }
      await AppDataSource.destroy();
    }
  }
}
}

main().then(() => {
  result.status = 'PASS';
  console.log(JSON.stringify(result));
}).catch(error => {
  result.status = 'FAIL';
  result.error = { name: error.name, code: error.code, message: error.message };
  console.error(JSON.stringify(result));
  process.exitCode = 1;
});
