import { describe, expect, it } from 'vitest';
import { requireDisposableClonePassword, requireDisposableCloneTarget } from './integration-db.guard';

describe('disposable MySQL clone guard', () => {
  it('accepts an explicit remote clone host and isolated database name', () => {
    expect(requireDisposableCloneTarget({ host: 'mysql-clone.internal', port: 3307, database: 'kuvik_calling_disposable_test', user: 'calling_test' }))
      .toEqual({ host: 'mysql-clone.internal', port: 3307, database: 'kuvik_calling_disposable_test', user: 'calling_test' });
  });

  it('accepts only the exact localhost clone with its dedicated account', () => {
    const originalName = process.env.DB_NAME;
    const originalHost = process.env.DB_HOST;
    const originalEnv = process.env.NODE_ENV;
    process.env.DB_NAME = 'test_kvuik_crm';
    process.env.DB_HOST = 'localhost';
    process.env.NODE_ENV = 'test';
    try {
      expect(requireDisposableCloneTarget({ host: 'localhost', port: 3306, database: 'kuvik_calling_disposable_test', user: 'calling_test_runner' }))
        .toEqual({ host: 'localhost', port: 3306, database: 'kuvik_calling_disposable_test', user: 'calling_test_runner' });
      expect(() => requireDisposableCloneTarget({ host: 'localhost', port: 3306, database: 'test_kvuik_crm', user: 'calling_test_runner' })).toThrow();
      expect(() => requireDisposableCloneTarget({ host: 'localhost', port: 3306, database: 'kuvik_calling_disposable_test', user: 'root' })).toThrow(/never root/);
      expect(() => requireDisposableCloneTarget({ host: 'localhost', port: 3307, database: 'kuvik_calling_disposable_test', user: 'calling_test_runner' })).toThrow();
    } finally {
      process.env.DB_NAME = originalName;
      process.env.DB_HOST = originalHost;
      process.env.NODE_ENV = originalEnv;
    }
  });

  it.each([
    [{ host: undefined, database: 'kuvik_disposable_test', user: 'tester' }, /explicit TEST_DB_HOST/],
    [{ host: 'localhost', database: 'kuvik_disposable_test', user: 'tester' }, /local\/default DB hosts/],
    [{ host: 'mysql-clone.internal', database: 'kuvik_crm', user: 'tester' }, /ending in _disposable_test/],
    [{ host: 'mysql-clone.internal', database: 'test; DROP DATABASE crm', user: 'tester' }, /simple identifier/],
    [{ host: 'localhost', database: 'kuvik_disposable_test', user: 'root' }, /never root/],
  ] as const)('rejects unsafe target %#', (target, message) => {
    expect(() => requireDisposableCloneTarget(target)).toThrow(message);
  });

  it('rejects a target that overlaps configured application DB settings', () => {
    const originalHost = process.env.DB_HOST;
    const originalName = process.env.DB_NAME;
    process.env.DB_HOST = 'mysql-clone.internal';
    process.env.DB_NAME = 'kuvik_calling_disposable_test';
    try {
      expect(() => requireDisposableCloneTarget({ host: 'mysql-clone.internal', database: 'kuvik_calling_disposable_test', user: 'tester' }))
        .toThrow(/overlaps the configured application database/);
    } finally {
      process.env.DB_HOST = originalHost;
      process.env.DB_NAME = originalName;
    }
  });

  it('requires a non-empty explicit clone password', () => {
    expect(() => requireDisposableClonePassword(undefined)).toThrow(/TEST_DB_PASSWORD/);
    expect(requireDisposableClonePassword('clone-only-password')).toBe('clone-only-password');
    expect(() => requireDisposableClonePassword('')).toThrow(/non-empty/);
  });
});
