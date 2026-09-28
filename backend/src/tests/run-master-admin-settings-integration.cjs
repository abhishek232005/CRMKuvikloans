process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'kuvik_crm_test';
require('ts-node/register/transpile-only');
require('./master-admin-settings.integration.ts');
