import { spawnSync } from 'node:child_process';

import 'dotenv/config';

const rawUrl = process.env.DATABASE_URL;

if (!rawUrl) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env first.');
  process.exit(1);
}

let databaseUrl;
try {
  databaseUrl = new URL(rawUrl);
} catch {
  console.error('DATABASE_URL is not a valid URL.');
  process.exit(1);
}

// dbmate uses lib/pq: local Postgres has no TLS, and `schema` is Prisma-only.
if (['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname)) {
  if (!databaseUrl.searchParams.has('sslmode')) {
    databaseUrl.searchParams.set('sslmode', 'disable');
  }
}
databaseUrl.searchParams.delete('schema');

const args = [
  '--no-dump-schema',
  '--migration-lock',
  '--url',
  databaseUrl.toString(),
  ...process.argv.slice(2),
];

const result = spawnSync('dbmate', args, { stdio: 'inherit' });

if (result.error) {
  if (result.error.code === 'ENOENT') {
    console.error('dbmate is not installed. Install it with: brew install dbmate');
  } else {
    console.error(result.error.message);
  }
  process.exit(1);
}

process.exit(result.status ?? 1);
