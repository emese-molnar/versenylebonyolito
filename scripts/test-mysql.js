// tesztek MySQL tesztadatbázison: npm run test:mysql
const { spawnSync } = require('child_process');
const path = require('path');

const files = ['algorithms.test.js', 'privacy.test.js', 'api.test.js', 'database.test.js']
    .map(f => path.join(__dirname, '..', 'tests', f));

// egymás után futnak, mert közös a tesztadatbázis
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], {
    stdio: 'inherit',
    env: { ...process.env, TEST_DB: 'mysql' }
});
process.exit(result.status ?? 1);
