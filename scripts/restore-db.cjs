#!/usr/bin/env node
// Restores a dump into a NEW local database, compares row counts and checks
// that no migration is pending. Never touches the source database.
// Usage:
//   node scripts/restore-db.cjs --dump backups/kb-<stamp>.dump [--target kb_restore_<stamp>]
//   [--recreate] [--force]
const { createHash } = require('node:crypto');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

require('dotenv').config({ quiet: true });

const TABLES = [
  'knowledge_bases',
  'documents',
  'chunks',
  'embeddings',
  'conversations',
  'messages',
  'employees',
  'departments',
  'employee_departments',
  'acl_groups',
  'acl_group_members',
  'audit_logs',
  'schema_migrations',
];

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      throw new Error(`unexpected argument: ${arg}`);
    }
    const name = arg.slice(2);
    if (name === 'recreate' || name === 'force') {
      args[name] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`missing value for --${name}`);
    }
    args[name] = value;
    index += 1;
  }
  return args;
}

function composeExec(composeFile, commandArgs, options = {}) {
  const result = spawnSync(
    'docker',
    ['compose', '-f', composeFile, 'exec', '-T', 'postgres', ...commandArgs],
    { encoding: 'utf8', ...options },
  );
  if (result.error) {
    const detail =
      typeof result.stderr === 'string' && result.stderr.trim().length > 0
        ? `: ${result.stderr.trim()}`
        : '';
    throw new Error(`${result.error.message}${detail}`);
  }
  return result;
}

function psqlCount(composeFile, user, database, table) {
  const result = composeExec(composeFile, [
    'psql',
    '-U',
    user,
    '-d',
    database,
    '-tAc',
    `select count(*) from ${table}`,
  ]);
  if (result.status !== 0) {
    throw new Error(`psql count failed for ${table}: ${result.stderr}`);
  }
  return Number(result.stdout.trim());
}

function stamp() {
  return new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const composeFile = process.env.COMPOSE_FILE ?? 'deploy/compose.yml';
  const user = process.env.POSTGRES_USER ?? 'postgres';
  const source = process.env.POSTGRES_DB ?? 'kb';
  const dumpPath = args.dump ? resolve(args.dump) : null;
  const target = args.target ?? `kb_restore_${stamp()}`;
  const force = args.force === true;

  if (!dumpPath || !existsSync(dumpPath)) {
    throw new Error('--dump <file> is required and must exist');
  }
  if (target === source) {
    throw new Error('refusing to restore over the source database');
  }
  if (!/^kb_restore_[A-Za-z0-9_]+$/.test(target) && !force) {
    throw new Error('target must match kb_restore_<suffix> unless --force is passed');
  }

  const exists = composeExec(composeFile, [
    'psql',
    '-U',
    user,
    '-d',
    'postgres',
    '-tAc',
    `select 1 from pg_database where datname = '${target}'`,
  ]);
  if (exists.status !== 0) {
    throw new Error(`failed to check target database: ${exists.stderr}`);
  }
  if (exists.stdout.trim() === '1') {
    if (!args.recreate) {
      throw new Error(`target database ${target} already exists; pass --recreate`);
    }
    const drop = composeExec(composeFile, ['dropdb', '-U', user, '--if-exists', target]);
    if (drop.status !== 0) {
      throw new Error(`failed to drop target database: ${drop.stderr}`);
    }
  }

  // template1 in the ParadeDB image already carries the extensions/schema;
  // template0 gives a clean database so the dump can create them itself.
  const create = composeExec(composeFile, ['createdb', '-U', user, '-T', 'template0', target]);
  if (create.status !== 0) {
    throw new Error(`createdb failed: ${create.stderr}`);
  }

  const sidecar = `${dumpPath}.sha256`;
  const dump = readFileSync(dumpPath);
  if (existsSync(sidecar)) {
    const expected = readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0];
    const actual = createHash('sha256').update(dump).digest('hex');
    if (expected !== actual) {
      throw new Error(`dump checksum mismatch: expected ${expected}, got ${actual}`);
    }
  }

  const startedAt = Date.now();
  const restore = composeExec(
    composeFile,
    ['pg_restore', '-U', user, '-d', target, '--no-owner', '--no-privileges', '--exit-on-error'],
    { input: dump, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 },
  );
  if (restore.status !== 0) {
    throw new Error(`pg_restore failed: ${restore.stderr}`);
  }
  const restoreMs = Date.now() - startedAt;

  const sourceUrl = process.env.DATABASE_URL;
  if (!sourceUrl) {
    throw new Error('DATABASE_URL is required to check migrations');
  }
  const targetUrl = new URL(sourceUrl);
  targetUrl.pathname = `/${target}`;
  const migrate = spawnSync('pnpm', ['migrate:status'], {
    env: { ...process.env, DATABASE_URL: targetUrl.toString() },
    encoding: 'utf8',
  });
  if (migrate.status !== 0) {
    throw new Error(`migrate:status failed: ${migrate.stderr}`);
  }
  const pendingMatch = /Pending:\s*(\d+)/.exec(migrate.stdout);
  const migrationsPending = pendingMatch ? Number(pendingMatch[1]) : null;

  const counts = [];
  let mismatches = 0;
  for (const table of TABLES) {
    const sourceCount = psqlCount(composeFile, user, source, table);
    const targetCount = psqlCount(composeFile, user, target, table);
    const match = sourceCount === targetCount;
    if (!match) {
      mismatches += 1;
    }
    counts.push({ table, source: sourceCount, target: targetCount, match });
  }

  console.log(
    JSON.stringify(
      {
        dump: dumpPath,
        source,
        target,
        restoreMs,
        migrationsPending,
        mismatches,
        counts,
      },
      null,
      2,
    ),
  );

  if (migrationsPending !== 0) {
    throw new Error(
      `restored database reports ${migrationsPending ?? 'unknown'} pending migration(s)`,
    );
  }
  if (mismatches > 0) {
    throw new Error(`${mismatches} table(s) differ between ${source} and ${target}`);
  }
}

try {
  main();
} catch (error) {
  console.error(`restore failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
