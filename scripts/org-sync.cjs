// Runs one organisation sync step against the configured database.
// Usage: pnpm org:sync [--full|--incremental|--reconcile] (default: incremental)
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

require('dotenv').config({ quiet: true });

function parseMode(argv) {
  const supported = new Set(['--full', '--incremental', '--reconcile']);
  const flags = argv.filter((arg) => supported.has(arg));
  if (flags.length > 1) {
    throw new Error('choose one of --full, --incremental, --reconcile');
  }
  return flags[0]?.slice(2) ?? 'incremental';
}

async function main() {
  const mode = parseMode(process.argv.slice(2));

  const { AppConfigModule } = require('../dist/config/app-config.module');
  const { PrismaModule } = require('../dist/infrastructure/db/prisma.module');
  const { OrgModule } = require('../dist/modules/org/org.module');
  const { OrgSyncService } = require('../dist/modules/org/org-sync.service');

  class OrgSyncCliModule {}
  Module({ imports: [AppConfigModule, PrismaModule, OrgModule] })(OrgSyncCliModule);

  const app = await NestFactory.createApplicationContext(OrgSyncCliModule, {
    logger: ['error', 'warn'],
  });

  try {
    const sync = app.get(OrgSyncService);
    const report =
      mode === 'full'
        ? await sync.fullSync()
        : mode === 'reconcile'
          ? await sync.reconcile()
          : await sync.incrementalSync();
    console.log(JSON.stringify({ mode, ...report }, null, 2));
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(`org sync failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
