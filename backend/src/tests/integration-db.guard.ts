type TestDbTarget = { host?: string; port?: string | number; database?: string; user?: string };

const normalizeHost = (host: string) => host.trim().toLowerCase().replace(/^\[|\]$/g, '');

/** Fail closed unless integration tests explicitly target a separately named disposable clone. */
export function requireDisposableCloneTarget(target: TestDbTarget = {
  host: process.env.TEST_DB_HOST,
  port: process.env.TEST_DB_PORT,
  database: process.env.TEST_DB_NAME,
  user: process.env.TEST_DB_USER,
}) {
  const host = target.host?.trim();
  const database = target.database?.trim();
  const user = target.user?.trim();
  if (!host || !database || !user) {
    throw new Error('Integration tests require explicit TEST_DB_HOST, TEST_DB_NAME, and TEST_DB_USER for a disposable clone.');
  }
  if (!/^[a-zA-Z0-9_]+$/.test(database) || !database.toLowerCase().endsWith('_disposable_test')) {
    throw new Error('TEST_DB_NAME must be a simple identifier ending in _disposable_test.');
  }
  const normalizedHost = normalizeHost(host);
  const localHost = ['localhost', '127.0.0.1', '::1'].includes(normalizedHost);
  const approvedLocalClone = normalizedHost === 'localhost'
    && database === 'kuvik_calling_disposable_test'
    && user === 'calling_test_runner'
    && Number(target.port ?? 3306) === 3306
    && process.env.DB_NAME === 'test_kvuik_crm';
  if (user.toLowerCase() === 'root') throw new Error('Integration tests must use the dedicated least-privilege database user, never root.');
  if (localHost && !approvedLocalClone || normalizedHost === '0.0.0.0') {
    throw new Error('Integration tests refuse local/default DB hosts; specify the isolated disposable-clone host.');
  }
  if (process.env.NODE_ENV === 'production' || process.env.DB_NAME === database || process.env.DB_HOST && normalizeHost(process.env.DB_HOST) === normalizedHost && !approvedLocalClone) {
    throw new Error('Integration test target overlaps the configured application database.');
  }
  if (localHost && !approvedLocalClone) throw new Error('Local disposable clone target does not match the exact approved database and test account.');
  return { host, port: Number(target.port ?? 3306), database, user };
}

export function requireTestDatabaseName(name = process.env.TEST_DB_NAME) {
  if (!name || !name.endsWith('_disposable_test')) {
    throw new Error('Integration tests require TEST_DB_NAME ending in _disposable_test.');
  }
  return name;
}

export function requireDisposableClonePassword(password = process.env.TEST_DB_PASSWORD) {
  if (password === undefined || password.length === 0) throw new Error('Integration tests require a non-empty TEST_DB_PASSWORD for the disposable clone.');
  return password;
}
