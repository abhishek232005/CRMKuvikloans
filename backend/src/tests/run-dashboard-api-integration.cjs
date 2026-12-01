process.env.SEED_ADMIN_EMAIL = 'admin@test.local';
process.env.SEED_ADMIN_PASSWORD = 'Test-Password-Only-For-Tests';
require('./configure-disposable-clone.cjs');
require('./dashboard.api.integration.ts');
