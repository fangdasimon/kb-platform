#!/usr/bin/env node
// Backs up the local compose PostgreSQL database as a custom-format dump.
// Usage:
//   node scripts/backup-db.cjs [--dir backups] [--retain-days 14]
//   COMPOSE_FILE=deploy/compose.yml POSTGRES_USER=postgres POSTGRES_DB=kb ...
const { createHash } = require('node:crypto');
const {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const MAX_BUFFER = 1024 * 1024 * 512;

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      throw new Error(`unexpected argument: ${arg}`);
    }
    const name = arg.slice(2);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`missing value for --${name}`);
    }
    args[name] = value;
    index += 1;
  }
  return args;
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
  const backupDir = resolve(args.dir ?? 'backups');
  const retainDays = Number(args['retain-days'] ?? '14');
  const user = process.env.POSTGRES_USER ?? 'postgres';
  const database = process.env.POSTGRES_DB ?? 'kb';

  if (!Number.isFinite(retainDays) || retainDays < 0) {
    throw new Error('--retain-days must be a number >= 0');
  }

  mkdirSync(backupDir, { recursive: true });
  const file = join(backupDir, `kb-${stamp()}.dump`);
  const result = spawnSync(
    'docker',
    [
      'compose',
      '-f',
      composeFile,
      'exec',
      '-T',
      'postgres',
      'pg_dump',
      '-U',
      user,
      '-Fc',
      '-d',
      database,
    ],
    { encoding: null, maxBuffer: MAX_BUFFER },
  );

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '');
    throw new Error(`pg_dump failed with exit code ${result.status}`);
  }

  writeFileSync(file, result.stdout, { mode: 0o600 });
  const sha256 = createHash('sha256').update(result.stdout).digest('hex');
  writeFileSync(`${file}.sha256`, `${sha256}  ${file}\n`, { mode: 0o600 });

  const removed = [];
  const cutoff = Date.now() - retainDays * 24 * 60 * 60 * 1000;
  for (const entry of readdirSync(backupDir)) {
    if (!/^kb-.*\.dump$/.test(entry)) {
      continue;
    }
    const path = join(backupDir, entry);
    if (path !== file && statSync(path).mtimeMs < cutoff) {
      unlinkSync(path);
      if (existsSync(`${path}.sha256`)) {
        unlinkSync(`${path}.sha256`);
      }
      removed.push(entry);
    }
  }

  console.log(
    JSON.stringify(
      {
        file,
        bytes: result.stdout.length,
        sha256,
        database,
        retainDays,
        removed,
      },
      null,
      2,
    ),
  );
}

try {
  main();
} catch (error) {
  console.error(`backup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
