require('dotenv').config();
require('ts-node/register/transpile-only');
const { requireDisposableCloneTarget, requireDisposableClonePassword } = require('./integration-db.guard.ts');

const target = requireDisposableCloneTarget();
const password = requireDisposableClonePassword();

process.env.NODE_ENV = 'test';
process.env.CALLING_DISPOSABLE_CLONE_TARGET = JSON.stringify(target);
process.env.DB_HOST = target.host;
process.env.DB_PORT = String(target.port);
process.env.DB_NAME = target.database;
process.env.DB_USER = target.user;
process.env.DB_PASSWORD = password;
process.env.CALLING_DISPOSABLE_CLONE_VERIFIED = '1';
