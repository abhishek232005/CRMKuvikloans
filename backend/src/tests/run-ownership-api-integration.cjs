process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'test_kuvik_crm';
require('ts-node/register/transpile-only');
require('./ownership.api.integration.ts');
