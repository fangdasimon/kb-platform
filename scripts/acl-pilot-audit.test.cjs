const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const SCRIPT = 'scripts/acl-pilot-audit.cjs';

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

test('requires a valid --kb uuid', () => {
  const missing = run([]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--kb must be a UUID/);

  const malformed = run(['--kb', 'not-a-uuid']);
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /--kb must be a UUID/);
});

test('rejects invalid options before booting the app', () => {
  const uuid = '11111111-1111-4111-8111-111111111111';

  const emptyQuery = run(['--kb', uuid, '--query', '']);
  assert.equal(emptyQuery.status, 1);
  assert.match(emptyQuery.stderr, /--query must be a non-empty string/);

  const badLimit = run(['--kb', uuid, '--limit', '0']);
  assert.equal(badLimit.status, 1);
  assert.match(badLimit.stderr, /--limit must be a positive integer/);

  const missingUnion = run(['--kb', uuid, '--details']);
  assert.equal(missingUnion.status, 1);
  assert.match(missingUnion.stderr, /--details requires at least one --union-id/);

  const unknown = run(['--kb', uuid, '--wat']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown argument: --wat/);
});
