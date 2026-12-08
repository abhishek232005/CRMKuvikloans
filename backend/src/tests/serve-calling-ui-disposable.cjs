// Local-only browser test server. It binds to loopback, uses the disposable DB guard,
// and provides short-lived session tokens for synthetic fixture users only.
const uiApiPort = Number(process.env.CALLING_UI_TEST_PORT || 5011);
const uiOrigin = process.env.CALLING_UI_TEST_ORIGIN || 'http://localhost:5176';
const uiApiHost = process.env.CALLING_UI_TEST_HOST || '127.0.0.1';
if (!['127.0.0.1', '::1'].includes(uiApiHost)) throw new Error('Disposable Calling UI API must bind to IPv4 or IPv6 loopback only.');
process.env.FRONTEND_URL = uiOrigin;
require('./configure-disposable-clone.cjs');
require('ts-node/register/transpile-only');

const jwt = require('jsonwebtoken');
const express = require('express');
const cors = require('cors');
const { env } = require('../config/env');
const { AppDataSource } = require('../config/data-source');
const { app } = require('../app');
const { getAuthUser } = require('../services/auth.service');
const { Role, User, UserRole } = require('../entities/access.entities');
const { RecordStatus } = require('../constants/enums');
const { randomUUID } = require('node:crypto');

const allowedRoles = new Set(['master_admin', 'super_admin', 'area_sales_manager', 'sales_executive']);
const testApp = express();
testApp.use(cors({ origin: uiOrigin, credentials: true }));
let temporarySuperAdminId;

async function createSuperAdminBrowserFixtureIfNeeded() {
  const existing = await AppDataSource.query(
    `SELECT user.id FROM users user
     INNER JOIN user_roles membership ON membership.user_id=user.id
     INNER JOIN roles role ON role.id=membership.role_id AND LOWER(role.code)='super_admin' AND role.status='active'
     WHERE user.status='active' AND user.deleted_at IS NULL LIMIT 1`,
  );
  if (existing.length) return;
  const role = await AppDataSource.getRepository(Role).findOneBy({ code: 'super_admin', status: RecordStatus.ACTIVE });
  if (!role) throw new Error('No active super_admin role exists in the disposable clone.');
  const userId = randomUUID();
  await AppDataSource.transaction(async manager => {
    await manager.getRepository(User).save({
      id: userId,
      email: `calling-ui-superadmin-${userId}@example.invalid`,
      passwordHash: `browser-e2e-only-${randomUUID()}`,
      firstName: 'Synthetic Calling',
      lastName: 'Super Admin',
      status: RecordStatus.ACTIVE,
    });
    await manager.getRepository(UserRole).save({ userId, roleId: role.id });
  });
  temporarySuperAdminId = userId;
}

async function start() {
  await AppDataSource.initialize();
  const [identity] = await AppDataSource.query('SELECT DATABASE() databaseName,CURRENT_USER() currentUser,@@hostname serverHostname,@@port serverPort,VERSION() mysqlVersion');
  if (identity.databaseName !== 'kuvik_calling_disposable_test' || AppDataSource.options.database !== 'kuvik_calling_disposable_test' || !String(identity.currentUser).startsWith('calling_test_runner@') || identity.serverHostname !== 'DESKTOP-IHFGONL' || Number(identity.serverPort) !== 3306 || !String(identity.mysqlVersion).startsWith('8.0.46')) {
    await AppDataSource.destroy();
    throw new Error('Refusing to start browser test server: disposable clone identity mismatch.');
  }
  const grants = (await AppDataSource.query('SHOW GRANTS')).map(row => String(Object.values(row)[0]));
  if (!grants.every(line => line.includes('USAGE ON *.*') || line.includes('`kuvik_calling_disposable_test`.*'))) {
    await AppDataSource.destroy();
    throw new Error('Refusing to start browser test server: test account has grants outside the disposable clone.');
  }
  console.log(`DISPOSABLE_DB_VERIFIED ${JSON.stringify({ database: identity.databaseName, account: identity.currentUser, host: identity.serverHostname, port: Number(identity.serverPort), mysql: identity.mysqlVersion })}`);
  await createSuperAdminBrowserFixtureIfNeeded();

  testApp.get('/__test/calling-session/:role', async (req, res) => {
    const roleCode = String(req.params.role).toLowerCase();
    if (!allowedRoles.has(roleCode)) return res.status(404).end();
    const [user] = await AppDataSource.query(
      `SELECT user.id FROM users user
       INNER JOIN user_roles membership ON membership.user_id=user.id
       INNER JOIN roles role ON role.id=membership.role_id AND LOWER(role.code)=? AND role.status='active'
       WHERE user.status='active' AND user.deleted_at IS NULL
       ORDER BY user.id LIMIT 1`,
      [roleCode],
    );
    if (!user) return res.status(404).json({ message: 'No disposable test fixture is available for this role.' });
    const accessToken = jwt.sign({ sub: user.id }, env.JWT_ACCESS_SECRET, { expiresIn: '10m' });
    return res.json({ accessToken, user: await getAuthUser(user.id) });
  });

  testApp.use(app);
  const server = testApp.listen(uiApiPort, uiApiHost, () => {
    console.log(`Disposable Calling UI test API listening on ${uiApiHost}:${uiApiPort}`);
  });
  const cleanupTemporaryUser = async () => {
    if (!temporarySuperAdminId || !AppDataSource.isInitialized) return;
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(UserRole).delete({ userId: temporarySuperAdminId });
      await manager.getRepository(User).delete({ id: temporarySuperAdminId });
    });
    temporarySuperAdminId = undefined;
  };
  const shutdown = async () => {
    server.close();
    await cleanupTemporaryUser();
    if (AppDataSource.isInitialized) await AppDataSource.destroy();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start().catch(async error => {
  console.error('Disposable Calling UI test server stopped:', error instanceof Error ? error.message : 'Unknown error');
  if (temporarySuperAdminId && AppDataSource.isInitialized) {
    try {
      await AppDataSource.transaction(async manager => {
        await manager.getRepository(UserRole).delete({ userId: temporarySuperAdminId });
        await manager.getRepository(User).delete({ id: temporarySuperAdminId });
      });
    } catch (cleanupError) {
      console.error('Could not clean temporary browser fixture:', cleanupError instanceof Error ? cleanupError.message : 'Unknown error');
    }
  }
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
  process.exitCode = 1;
});
