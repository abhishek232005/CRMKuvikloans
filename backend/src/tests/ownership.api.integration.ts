import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { app } from '../app';
import { AppDataSource } from '../config/data-source';
import { env } from '../config/env';
import { ApplicationStatus, LeadStatus, RecordStatus } from '../constants/enums';
import { Permission, Role, RolePermission, User, UserRole } from '../entities/access.entities';
import { Customer, Lead, LoanProduct } from '../entities/crm.entities';
import { LoanApplication } from '../entities/lifecycle.entities';
import { AuditLog } from '../entities/work-finance.entities';
import { AuthSession } from '../entities/auth.entities';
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
    const codes = ['customers.view', 'leads.view', 'applications.view'];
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
      const appsResponse = await get('/applications?limit=100', user); assert.equal(appsResponse.status, 200);
      const appsBody = await appsResponse.json() as { data: LoanApplication[] }; assert.deepEqual(appsBody.data.map(row => row.id), [applicationIds[i]]);
    }
    assert.equal((await get(`/customers/${customerIds[1]}`, employees[0])).status, 403);
    assert.equal((await get(`/leads/${leadIds[1]}`, employees[0])).status, 403);
    assert.equal((await get(`/applications/${applicationIds[1]}`, employees[0])).status, 403);

    const adminLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.local', password: 'Test-Password-Only-For-Tests' }) });
    assert.equal(adminLogin.status, 200);
    const adminBody = await adminLogin.json() as { data: { accessToken: string } };
    const adminRequest = (path: string, method: string, body?: Record<string, unknown>) => fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${adminBody.data.accessToken}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const assignedCustomer = await adminRequest('/assignments', 'POST', { entityType: 'customer', recordId: customerIds[0], userId: employees[1].id }); assert.equal(assignedCustomer.status, 200);
    const assignedLead = await adminRequest('/assignments', 'POST', { entityType: 'lead', recordId: leadIds[1], userId: employees[0].id }); assert.equal(assignedLead.status, 200);
    const assignedApplication = await adminRequest('/assignments', 'POST', { entityType: 'application', recordId: applicationIds[1], userId: employees[0].id }); assert.equal(assignedApplication.status, 200);
    const adminCustomers = await adminRequest('/customers?limit=100', 'GET'); const adminCustomersBody = await adminCustomers.json() as { data: Customer[] };
    assert.ok(customerIds.every(id => adminCustomersBody.data.some(row => row.id === id)));
    const reassignedCustomers = await get('/customers?limit=100', employees[1]); const reassignedCustomersBody = await reassignedCustomers.json() as { data: Customer[] };
    assert.ok(reassignedCustomersBody.data.some(row => row.id === customerIds[0]));
    const reassignedLeads = await get('/leads?limit=100', employees[0]); const reassignedLeadsBody = await reassignedLeads.json() as { data: Lead[] };
    assert.ok(reassignedLeadsBody.data.some(row => row.id === leadIds[1]));
    const reassignedApps = await get('/applications?limit=100', employees[0]); const reassignedAppsBody = await reassignedApps.json() as { data: LoanApplication[] };
    assert.ok(reassignedAppsBody.data.some(row => row.id === applicationIds[1]));
    const customerAfterAssignment = await AppDataSource.getRepository(Customer).findOneByOrFail({ id: customerIds[0] });
    assert.equal(customerAfterAssignment.intakeLeadId, leadIds[0]);

    const deactivate = await adminRequest(`/users/${employees[1].id}`, 'PUT', { status: RecordStatus.INACTIVE }); assert.equal(deactivate.status, 200);
    const inactiveLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[1].email, password: 'Initial-Password-123' }) }); assert.equal(inactiveLogin.status, 401);
    assert.ok(await AppDataSource.getRepository(Customer).existsBy({ id: customerIds[1] }));
    const reassignedInactiveData = await adminRequest('/assignments', 'POST', { entityType: 'customer', recordId: customerIds[1], userId: employees[0].id }); assert.equal(reassignedInactiveData.status, 200);

    const reset = await adminRequest(`/users/${employees[0].id}`, 'PUT', { password: 'Admin-Reset-Password-123' }); assert.equal(reset.status, 200);
    const resetLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: 'Admin-Reset-Password-123' }) }); assert.equal(resetLogin.status, 200);
    const resetLoginBody = await resetLogin.json() as { data: { accessToken: string } };
    const changed = await fetch(`${base}/auth/change-password`, { method: 'POST', headers: { authorization: `Bearer ${resetLoginBody.data.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: 'Admin-Reset-Password-123', newPassword: 'Employee-Changed-Password-456' }) }); assert.equal(changed.status, 200);
    const changedLogin = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: employees[0].email, password: 'Employee-Changed-Password-456' }) }); assert.equal(changedLogin.status, 200);
    const duplicate = await adminRequest('/users', 'POST', { email: employees[0].email, firstName: 'Duplicate', password: 'Duplicate-Password-123', roleIds: [role.id] }); assert.equal(duplicate.status, 409);
    console.info('CRM ownership API integration checks passed.');
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    if (applicationIds.length) await AppDataSource.getRepository(LoanApplication).delete(applicationIds);
    if (customerIds.length) await AppDataSource.getRepository(Customer).update(customerIds.map(id => ({ id })), { intakeLeadId: undefined });
    if (leadIds.length) await AppDataSource.getRepository(Lead).delete(leadIds);
    if (customerIds.length) await AppDataSource.getRepository(Customer).delete(customerIds);
    if (userIds.length) {
      await AppDataSource.getRepository(AuditLog).delete({ entityId: In([...customerIds, ...leadIds, ...applicationIds]) });
      await AppDataSource.getRepository(AuditLog).delete(userIds.map(userId => ({ userId })));
      await AppDataSource.getRepository(AuthSession).delete(userIds.map(userId => ({ userId })));
      await AppDataSource.getRepository(UserRole).delete(userIds.map(userId => ({ userId })));
      await AppDataSource.getRepository(User).delete(userIds);
    }
    await AppDataSource.destroy();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
