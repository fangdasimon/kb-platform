#!/usr/bin/env node
// Retention cleanup CLI. Defaults to a dry-run; pass --apply to delete.
// Usage: pnpm retention:cleanup [--apply]
require('dotenv').config({ quiet: true });

async function main() {
  const apply = process.argv.includes('--apply');
  const { NestFactory } = require('@nestjs/core');
  const { RetentionModule } = require('../dist/modules/retention/retention.module');
  const { RetentionService } = require('../dist/modules/retention/retention.service');

  const app = await NestFactory.createApplicationContext(RetentionModule, { logger: false });
  try {
    const report = await app.get(RetentionService).run({ dryRun: !apply });
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...report }, null, 2));
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(
    `retention cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
