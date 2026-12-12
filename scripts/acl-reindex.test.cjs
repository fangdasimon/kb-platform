const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const SCRIPT = 'scripts/acl-reindex.cjs';

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

test('requires exactly one of --document or --kb', () => {
  const result = run([]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /choose exactly one of --document <uuid> or --kb <uuid>/);

  const both = run(['--document', '11111111-1111-4111-8111-111111111111', '--kb', 'x']);
  assert.equal(both.status, 1);
  assert.match(both.stderr, /choose exactly one/);
});

test('rejects a malformed uuid before touching the database', () => {
  const result = run(['--document', 'not-a-uuid']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--document must be a UUID/);

  const missingValue = run(['--kb']);
  assert.equal(missingValue.status, 1);
  assert.match(missingValue.stderr, /--kb must be a UUID/);
});
