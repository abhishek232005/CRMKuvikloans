// Guarded opt-in runner. This file never creates a database and never runs migrations.
require('dotenv').config({ path: require('node:path').resolve(__dirname, '../../.env') });
require('../tests/configure-disposable-clone.cjs');
require('ts-node/register/transpile-only');

const { runCallingDemoDisposableSeed } = require('./calling-demo-disposable.ts');

runCallingDemoDisposableSeed().catch(error => {
  // Avoid dumping environment values or connection objects into logs.
  console.error('Calling DEMO seed stopped:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
});
