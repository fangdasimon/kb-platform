#!/usr/bin/env node
// Rebuilds the chunks/embeddings ACL copies from the documents table.
// Usage: pnpm acl:reindex -- --document <uuid> | --kb <uuid>
require('dotenv').config({ quiet: true });

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseTarget(argv) {
  const documentIndex = argv.indexOf('--document');
  const kbIndex = argv.indexOf('--kb');
  if ((documentIndex === -1) === (kbIndex === -1)) {
    throw new Error('choose exactly one of --document <uuid> or --kb <uuid>');
  }
  const index = documentIndex === -1 ? kbIndex : documentIndex;
  const value = argv[index + 1];
  if (!value || !UUID_PATTERN.test(value)) {
    throw new Error(`${argv[index]} must be a UUID`);
  }
  return documentIndex === -1
    ? { mode: 'kb', kbId: value.toLowerCase() }
    : { mode: 'document', documentId: value.toLowerCase() };
}

async function main() {
  const target = parseTarget(process.argv.slice(2));
  const { NestFactory } = require('@nestjs/core');
  const { AclReindexModule } = require('../dist/modules/admin/acl-reindex.module');
  const {
    DocumentAclReindexService,
  } = require('../dist/modules/admin/document-acl-reindex.service');

  const app = await NestFactory.createApplicationContext(AclReindexModule, {
    logger: ['error', 'warn'],
  });
  try {
    const reindex = app.get(DocumentAclReindexService);
    const report =
      target.mode === 'document'
        ? await reindex.reindexDocument(target.documentId, 'command')
        : await reindex.reindexKnowledgeBase(target.kbId, 'command');
    console.log(JSON.stringify({ mode: target.mode, ...report }, null, 2));
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(`acl reindex failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
