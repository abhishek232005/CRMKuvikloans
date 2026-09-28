import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { app } from '../app';
import { AppDataSource } from '../config/data-source';
import { RecordStatus } from '../constants/enums';
import { Role, User, UserRole } from '../entities/access.entities';
import { AuthSession } from '../entities/auth.entities';
import { requireTestDatabaseName } from './integration-db.guard';

const suffix = `master-settings-${Date.now()}`;

async function run() {
  requireTestDatabaseName(process.env.DB_NAME ?? '');
  await AppDataSource.initialize();
  const server = app.listen(0);
  let masterId: string | undefined;
  let employeeId: string | undefined;
  try {
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/v1`;
    const roles = AppDataSource.getRepository(Role);
    const users = AppDataSource.getRepository(User);
    const masterRole = await roles.findOneBy({ code: 'master_admin' }) ?? await roles.save({ code: 'master_admin', name: 'Master Admin', status: RecordStatus.ACTIVE });
    const employeeRole = await roles.findOneByOrFail({ code: 'sales_executive' });
    const initialPassword = 'Master-Initial-Password-123';
    const master = await users.save({ email: `${suffix}@test.local`, firstName: 'Master', passwordHash: await bcrypt.hash(initialPassword, 12), status: RecordStatus.ACTIVE });
    masterId = master.id;
    await AppDataSource.getRepository(UserRole).save({ userId: master.id, roleId: masterRole.id });
    const employee = await users.save({ email: `${suffix}-employee@test.local`, firstName: 'Employee', passwordHash: await bcrypt.hash('Employee-Initial-Password-123', 12), status: RecordStatus.ACTIVE });
    employeeId = employee.id;
    await AppDataSource.getRepository(UserRole).save({ userId: employee.id, roleId: employeeRole.id });

    const login = async (email: string, password: string) => fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const masterLogin = await login(master.email, initialPassword);
    assert.equal(masterLogin.status, 200);
    const masterToken = (await masterLogin.json() as { data: { accessToken: string } }).data.accessToken;
    const request = (token: string, path: string, body: Record<string, unknown>) => fetch(`${base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await request(masterToken, '/auth/verify-password', { email: master.email, currentPassword: initialPassword })).status, 200);
    const newEmail = `${suffix}-new@test.local`;
    const newPassword = 'Master-New-Password-456';
    assert.equal((await request(masterToken, '/auth/change-password', { email: master.email, currentPassword: initialPassword, newEmail, newPassword })).status, 200);
    const changed = await users.findOneByOrFail({ id: master.id });
    assert.equal(changed.email, newEmail);
    assert.match(changed.passwordHash, /^\$2[aby]\$/);
    assert.equal(await bcrypt.compare(newPassword, changed.passwordHash), true);
    assert.equal((await login(master.email, initialPassword)).status, 401);
    assert.equal((await login(newEmail, newPassword)).status, 200);

    const employeeLogin = await login(employee.email, 'Employee-Initial-Password-123');
    assert.equal(employeeLogin.status, 200);
    const employeeToken = (await employeeLogin.json() as { data: { accessToken: string } }).data.accessToken;
    assert.equal((await request(employeeToken, '/auth/verify-password', { email: employee.email, currentPassword: 'Employee-Initial-Password-123' })).status, 403);
    assert.equal((await request(employeeToken, '/auth/change-password', { email: employee.email, currentPassword: 'Employee-Initial-Password-123', newPassword: 'Employee-New-Password-456' })).status, 403);
    console.info('Master Admin Settings integration checks passed.');
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    if (masterId || employeeId) {
      const ids = [masterId, employeeId].filter((id): id is string => Boolean(id));
      await AppDataSource.getRepository(AuthSession).delete(ids.map(userId => ({ userId })));
      await AppDataSource.getRepository(UserRole).delete(ids.map(userId => ({ userId })));
      await AppDataSource.getRepository(User).delete(ids);
    }
    await AppDataSource.destroy();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
