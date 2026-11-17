process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'test_kuvik_crm';
process.env.SEED_ADMIN_EMAIL = 'admin@test.local';
process.env.SEED_ADMIN_PASSWORD = 'Test-Password-Only-For-Tests';
require('ts-node/register/transpile-only');
require('./dashboard.api.integration.ts');
