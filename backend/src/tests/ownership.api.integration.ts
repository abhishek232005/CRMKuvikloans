import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { app } from '../app';
import { AppDataSource } from '../config/data-source';
import { env } from '../config/env';
import { ApplicationStatus, LeadStatus, RecordStatus } from '../constants/enums';
import { Permission, Role, RolePermission, User, UserRole } from '../entities/access.entities';
import { Customer, Lead, LoanProduct } from '../entities/crm.entities';
import { LoanApplication } from '../entities/lifecycle.entities';
import { AuditLog } from '../entities/work-finance.entities';
import { AuthSession, PasswordResetToken } from '../entities/auth.entities';
import { In } from 'typeorm';
import { requireTestDatabaseName } from './integration-db.guard';

const prefix = `QA-OWN-${Date.now().toString().slice(-8)}`;
const userIds: string[] = [];
const customerIds: string[] = [];
const leadIds: string[] = [];
const applicationIds: string[] = [];

async function run() {
  requireTestDatabaseName(process.env.DB_NAME ?? '');
  await AppDataSource.initialize();
  const server = app.listen(0);
  try {
    await new Promise<void>(resolve => server.once('listening', resolve));
    const role = await AppDataSource.getRepository(Role).findOneByOrFail({ code: 'sales_executive' });
    const codes = ['customers.view', 'leads.view', 'leads.create', 'leads.update', 'leads.share', 'applications.view'];
    const permissions = await AppDataSource.getRepository(Permission).findBy(codes.map(code => ({ code })));
    for (const permission of permissions) await AppDataSource.getRepository(RolePermission).insert({ roleId: role.id, permissionId: permission.id }).catch(() => undefined);
    const userRepo = AppDataSource.getRepository(User);
    const employees = await Promise.all(['one', 'two'].map(async (label) => userRepo.save({ email: `${prefix}-${label}@test.local`, firstName: label, passwordHash: await bcrypt.hash('Initial-Password-123', 12), status: RecordStatus.ACTIVE })));
    userIds.push(...employees.map(user => user.id));
    await AppDataSource.getRepository(UserRole).insert(employees.map(user => ({ userId: user.id, roleId: role.id })));
    const product = await AppDataSource.getRepository(LoanProduct).findOneByOrFail({ status: RecordStatus.ACTIVE });
    const customers = await AppDataSource.getRepository(Customer).save(employees.map((user, i) => ({ businessId: `${prefix}-C${i}`, fullName: `QA Ownership ${i}`, mobile: `8${Date.now().toString().slice(-9)}${i}`, createdByUserId: user.id })));
    customerIds.push(...customers.map(customer => customer.id));
    const leads = await AppDataSource.getRepository(Lead).save(customers.map((customer, i) => ({ businessId: `${prefix}-L${i}`, customerId: customer.id, assignedToId: employees[i].id, productId: product.id, requiredAmount: '10000.00', status: LeadStatus.NEW })));
    leadIds.push(...leads.map(lead => lead.id));
    const applications = await AppDataSource.getRepository(LoanApplication).save(customers.map((customer, i) => ({ businessId: `${prefix}-A${i}`, customerId: customer.id, leadId: leads[i].id, productId: product.id, assignedRmId: employees[i].id, requestedAmount: '10000.00', status: ApplicationStatus.DRAFT })));
    applicationIds.push(...applications.map(application => application.id));
    for (let i = 0; i < customers.length; i++) { customers[i].intakeLeadId = leads[i].id; await AppDataSource.getRepository(Customer).save(customers[i]); }

    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/v1`;
    const token = (userId: string) => jwt.sign({ sub: userId }, env.JWT_ACCESS_SECRET, { expiresIn: '5m' });
    const get = async (path: string, asUser: User) => fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token(asUser.id)}` } });
    for (const [i, user] of employees.entries()) {
      const customersResponse = await get('/customers?limit=100', user); assert.equal(customersResponse.status, 200);
      const customersBody = await customersResponse.json() as { data: Customer[] }; assert.deepEqual(customersBody.data.map(row => row.id), [customerIds[i]]);
      const leadsResponse = await get('/leads?limit=100', user); assert.equal(leadsResponse.status, 200);
      const leadsBody = await leadsResponse.json() as { data: Lead[] }; assert.deepEqual(leadsBody.data.map(row => row.id), [leadIds[i]]);
      const appsResponse = await get('/applications?limit=100', user); assert.equal(appsResponse.status, 403);
    }
    assert.equal((await get(`/customers/${customerIds[1]}`, employees[0])).status, 403);
    assert.equal((await get(`/leads/${leadIds[1]}`, employees[0])).status, 403);
    assert.equal((await get(`/applications/${applicationIds[1]}`, employees[0])).status, 403);

    const employeeRequest = (user: User, path: string, method: string, body?: Record<string, unknown>) => fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token(user.id)}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const normalLeadRefs = await employeeRequest(employees[1], '/reference-data', 'GET'); assert.equal(normalLeadRefs.status, 200);
    const normalLeadRefsBody = await normalLeadRefs.json() as { data: { customers: Customer[] } };
    assert.ok(!normalLeadRefsBody.data.customers.some(customer => customer.id === customerIds[0]));
    assert.equal((await employeeRequest(employees[0], `/leads/${leadIds[0]}/shares`, 'POST', { sharedToId: employees[1].id })).status, 201);
    const sharedLeadRefs = await employeeRequest(employees[1], `/reference-data?leadId=${leadIds[0]}`, 'GET'); assert.equal(sharedLeadRefs.status, 200);
    const sharedLeadRefsBody = await sharedLeadRefs.json() as { data: { customers: Customer[] } };
    assert.ok(sharedLeadRefsBody.data.customers.some(customer => customer.id === customerIds[0]));
    assert.equal((await employeeRequest(employees[1], `/reference-data?leadId=${leadIds[1]}`, 'GET')).status, 403);
    assert.equal((await employeeRequest(employees[1], `/leads/${leadIds[0]}`, 'PUT', { customerId: customerIds[0], requiredAmount: 11000 })).status, 200);
    const assignedEmployeeCustomers = await employeeRequest(employees[1], `/customers?limit=100&employeeUserId=${employees[1].id}`, 'GET');
    assert.equal(assignedEmployeeCustomers.status, 200);
    const assignedEmployeeBody = await assignedEmployeeCustomers.json() as { data: Customer[] };
    assert.deepEqual(assignedEmployeeBody.data.map(row => row.id), [customerIds[1]]);
    const leadUpdate = await employeeRequest(employees[0], `/leads/${leadIds[0]}`, 'PUT', { requiredAmount: 12000, status: LeadStatus.CONTACTED });
    assert.equal(leadUpdate.status, 200);
    const forbiddenLeadReassignment = await employeeRequest(employees[0], `/leads/${leadIds[0]}`, 'PUT', { assignedToId: employees[1].id });
    assert.equal(forbiddenLeadReassignment.status, 403);

    const employeeLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: 'Initial-Password-123' }) });
    assert.equal(employeeLogin.status, 200);
    const employeeLoginBody = await employeeLogin.json() as { data: { accessToken: string } };
    const verifyPassword = (email: string, currentPassword: string) => fetch(`${base}/auth/verify-password`, { method: 'POST', headers: { authorization: `Bearer ${employeeLoginBody.data.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ email, currentPassword }) });
    assert.equal((await verifyPassword('wrong@test.local', 'Initial-Password-123')).status, 403);
    assert.equal((await verifyPassword(employees[0].email, 'Initial-Password-123')).status, 403);
    const employeePasswordChange = await fetch(`${base}/auth/change-password`, { method: 'POST', headers: { authorization: `Bearer ${employeeLoginBody.data.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, currentPassword: 'Initial-Password-123', newPassword: 'Employee-Verified-Password-789' }) });
    assert.equal(employeePasswordChange.status, 403);
    assert.equal((await employeeRequest(employees[0], '/users/verify-password', 'POST', { email: employees[0].email, currentPassword: 'Initial-Password-123' })).status, 403);
    assert.equal((await employeeRequest(employees[0], '/users/change-password', 'POST', { email: employees[0].email, currentPassword: 'Initial-Password-123', newPassword: 'Employee-Verified-Password-789' })).status, 403);
    const employeeResetToken = randomBytes(32).toString('base64url');
    await AppDataSource.getRepository(PasswordResetToken).save({ userId: employees[0].id, tokenHash: createHash('sha256').update(employeeResetToken).digest('hex'), expiresAt: new Date(Date.now() + 60_000) });
    const employeePasswordReset = await fetch(`${base}/auth/reset-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: employeeResetToken, password: 'Employee-Verified-Password-789' }) });
    assert.equal(employeePasswordReset.status, 403);

    const masterRole = await AppDataSource.getRepository(Role).findOneBy({ code: 'master_admin' }) ?? await AppDataSource.getRepository(Role).save({ code: 'master_admin', name: 'Master Admin', status: RecordStatus.ACTIVE });
    const masterPassword = 'Master-Initial-Password-123';
    const master = await userRepo.save({ email: `${prefix}-master@test.local`, firstName: 'Master', passwordHash: await bcrypt.hash(masterPassword, 12), status: RecordStatus.ACTIVE });
    userIds.push(master.id);
    await AppDataSource.getRepository(UserRole).insert({ userId: master.id, roleId: masterRole.id });
    const masterLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: master.email, password: masterPassword }) });
    assert.equal(masterLogin.status, 200);
    const masterToken = (await masterLogin.json() as { data: { accessToken: string } }).data.accessToken;
    const masterRequest = (path: string, body: Record<string, unknown>) => fetch(`${base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${masterToken}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await masterRequest('/auth/verify-password', { email: master.email, currentPassword: masterPassword })).status, 200);
    const masterNewEmail = `${prefix}-master-new@test.local`;
    const masterNewPassword = 'Master-New-Password-456';
    assert.equal((await masterRequest('/auth/change-password', { email: master.email, currentPassword: masterPassword, newEmail: masterNewEmail, newPassword: masterNewPassword })).status, 200);
    const updatedMaster = await userRepo.findOneByOrFail({ id: master.id });
    assert.equal(updatedMaster.email, masterNewEmail);
    assert.match(updatedMaster.passwordHash, /^\$2[aby]\$/);
    assert.equal(await bcrypt.compare(masterNewPassword, updatedMaster.passwordHash), true);
    assert.equal((await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: master.email, password: masterPassword }) })).status, 401);
    assert.equal((await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: masterNewEmail, password: masterNewPassword }) })).status, 200);

    const adminLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.local', password: 'Test-Password-Only-For-Tests' }) });
    assert.equal(adminLogin.status, 200);
    const adminBody = await adminLogin.json() as { data: { accessToken: string } };
    const adminRequest = (path: string, method: string, body?: Record<string, unknown>) => fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${adminBody.data.accessToken}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const adminVerifyPassword = await adminRequest('/auth/verify-password', 'POST', { email: 'admin@test.local', currentPassword: 'Test-Password-Only-For-Tests' });
    assert.equal(adminVerifyPassword.status, 200);
    const wrongEmployeePassword = await adminRequest('/users/verify-password', 'POST', { email: employees[0].email, currentPassword: 'Wrong-Password-123' });
    assert.equal(wrongEmployeePassword.status, 400);
    const validEmployeePassword = await adminRequest('/users/verify-password', 'POST', { email: employees[0].email, currentPassword: 'Initial-Password-123' });
    assert.equal(validEmployeePassword.status, 200);
    const newEmployeePassword = 'Admin-Changed-Employee-Password-789';
    const rejectedEmployeeChange = await adminRequest('/users/change-password', 'POST', { email: employees[0].email, currentPassword: 'Wrong-Password-123', newPassword: newEmployeePassword });
    assert.equal(rejectedEmployeeChange.status, 400);
    const changedEmployeePassword = await adminRequest('/users/change-password', 'POST', { email: employees[0].email, currentPassword: 'Initial-Password-123', newPassword: newEmployeePassword });
    assert.equal(changedEmployeePassword.status, 200);
    const employeePasswordHash = (await userRepo.findOneByOrFail({ id: employees[0].id })).passwordHash;
    assert.match(employeePasswordHash, /^\$2[aby]\$/);
    assert.equal(await bcrypt.compare(newEmployeePassword, employeePasswordHash), true);
    assert.notEqual(employeePasswordHash, newEmployeePassword);
    const employeeNewPasswordLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: newEmployeePassword }) });
    assert.equal(employeeNewPasswordLogin.status, 200);
    const employeeNewPasswordBody = await employeeNewPasswordLogin.json() as { data: { accessToken: string } };
    const employeeNewPasswordCookie = employeeNewPasswordLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(employeeNewPasswordCookie);
    const employeeLogoutAfterChange = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${employeeNewPasswordBody.data.accessToken}`, cookie: employeeNewPasswordCookie } });
    assert.equal(employeeLogoutAfterChange.status, 200);
    assert.equal((await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: newEmployeePassword }) })).status, 200);
    assert.equal((await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: 'Initial-Password-123' }) })).status, 401);
    const assignedCustomer = await adminRequest('/assignments', 'POST', { entityType: 'customer', recordId: customerIds[0], userId: employees[1].id }); assert.equal(assignedCustomer.status, 200);
    const assignedLead = await adminRequest('/assignments', 'POST', { entityType: 'lead', recordId: leadIds[1], userId: employees[0].id }); assert.equal(assignedLead.status, 200);
    const assignedApplication = await adminRequest('/assignments', 'POST', { entityType: 'application', recordId: applicationIds[1], userId: employees[0].id }); assert.equal(assignedApplication.status, 200);
    const adminCustomers = await adminRequest('/customers?limit=100', 'GET'); const adminCustomersBody = await adminCustomers.json() as { data: Customer[] };
    assert.ok(customerIds.every(id => adminCustomersBody.data.some(row => row.id === id)));
    const reassignedCustomers = await get('/customers?limit=100', employees[1]); const reassignedCustomersBody = await reassignedCustomers.json() as { data: Customer[] };
    assert.ok(reassignedCustomersBody.data.some(row => row.id === customerIds[0]));
    const reassignedLeads = await get('/leads?limit=100', employees[0]); const reassignedLeadsBody = await reassignedLeads.json() as { data: Lead[] };
    assert.ok(reassignedLeadsBody.data.some(row => row.id === leadIds[1]));
    assert.equal((await get('/applications?limit=100', employees[0])).status, 403);
    const customerAfterAssignment = await AppDataSource.getRepository(Customer).findOneByOrFail({ id: customerIds[0] });
    assert.equal(customerAfterAssignment.intakeLeadId, leadIds[0]);

    const deactivate = await adminRequest(`/users/${employees[1].id}`, 'PUT', { status: RecordStatus.INACTIVE }); assert.equal(deactivate.status, 200);
    const inactiveLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[1].email, password: 'Initial-Password-123' }) }); assert.equal(inactiveLogin.status, 401);
    assert.ok(await AppDataSource.getRepository(Customer).existsBy({ id: customerIds[1] }));
    const reassignedInactiveData = await adminRequest('/assignments', 'POST', { entityType: 'customer', recordId: customerIds[1], userId: employees[0].id }); assert.equal(reassignedInactiveData.status, 200);

    const reset = await adminRequest(`/users/${employees[0].id}`, 'PUT', { password: 'Admin-Reset-Password-123' }); assert.equal(reset.status, 200);
    const resetHash = (await userRepo.findOneByOrFail({ id: employees[0].id })).passwordHash;
    assert.match(resetHash, /^\$2[aby]\$/);
    assert.equal(await bcrypt.compare('Admin-Reset-Password-123', resetHash), true);
    const resetLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: 'Admin-Reset-Password-123' }) }); assert.equal(resetLogin.status, 200);
    const resetLoginBody = await resetLogin.json() as { data: { accessToken: string } };
    const employeeSelfChange = await fetch(`${base}/auth/change-password`, { method: 'POST', headers: { authorization: `Bearer ${resetLoginBody.data.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: 'Admin-Reset-Password-123', newPassword: 'Employee-Changed-Password-456' }) }); assert.equal(employeeSelfChange.status, 403);
    const previouslyAdminChangedPasswordLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: newEmployeePassword }) }); assert.equal(previouslyAdminChangedPasswordLogin.status, 401);
    const oldEmployeePasswordLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: 'Initial-Password-123' }) }); assert.equal(oldEmployeePasswordLogin.status, 401);
    const duplicate = await adminRequest('/users', 'POST', { email: employees[0].email, firstName: 'Duplicate', password: 'Duplicate-Password-123', roleIds: [role.id] }); assert.equal(duplicate.status, 409);
    console.info('CRM ownership API integration checks passed.');
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    if (applicationIds.length) await AppDataSource.getRepository(LoanApplication).delete(applicationIds);
    if (customerIds.length) await AppDataSource.getRepository(Customer).update(customerIds.map(id => ({ id })), { intakeLeadId: undefined });
    if (leadIds.length) await AppDataSource.getRepository(Lead).delete(leadIds);
    if (customerIds.length) await AppDataSource.getRepository(Customer).delete(customerIds);
    if (userIds.length) {
      await AppDataSource.getRepository(PasswordResetToken).delete(userIds.map(userId => ({ userId })));
      await AppDataSource.getRepository(AuditLog).delete({ entityId: In([...customerIds, ...leadIds, ...applicationIds]) });
      await AppDataSource.getRepository(AuditLog).delete(userIds.map(entityId => ({ entityId })));
      await AppDataSource.getRepository(AuditLog).delete(userIds.map(userId => ({ userId })));
      await AppDataSource.getRepository(AuthSession).delete(userIds.map(userId => ({ userId })));
      await AppDataSource.getRepository(UserRole).delete(userIds.map(userId => ({ userId })));
      await AppDataSource.getRepository(User).delete(userIds);
    }
    await AppDataSource.destroy();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
