// Creates a dedicated evaluation KB and imports docs/evals/fixtures/corpus.
// Usage: pnpm eval:prepare [--api http://127.0.0.1:3000] [--name "P2 Eval Corpus"]
const { readdirSync, readFileSync } = require('node:fs');
const { basename, join, resolve } = require('node:path');

require('dotenv').config();

const DEFAULT_API = 'http://127.0.0.1:3000';
const DEFAULT_NAME = 'P2 Eval Corpus';
const DEFAULT_DIR = 'docs/evals/fixtures/corpus';
const POLL_INTERVAL_MS = 500;
const POLL_TIMEOUT_MS = 180_000;

function parseArgs(argv) {
  const args = { api: DEFAULT_API, name: DEFAULT_NAME, dir: DEFAULT_DIR };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--api' || arg === '--name' || arg === '--dir') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`missing value for ${arg}`);
      }
      args[arg.slice(2)] = value;
      index += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  process.env.FEISHU_ENABLED = 'false';
  process.env.QA_KB_ID = process.env.QA_KB_ID || '00000000-0000-4000-8000-0000000000b1';

  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/app.module');
  const { PrismaService } = require('../dist/infrastructure/db/prisma.service');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    const prisma = app.get(PrismaService);
    const department = await prisma.department.findFirst({ orderBy: { createdAt: 'asc' } });
    if (!department) {
      throw new Error(
        'Run the demo seed first: docker compose -f deploy/compose.yml run --rm seed',
      );
    }

    const evalUnionId = process.env.EVAL_UNION_ID || 'eval-union-001';
    const employee = await prisma.employee.upsert({
      where: { unionId: evalUnionId },
      update: { status: 'active' },
      create: {
        unionId: evalUnionId,
        name: 'Eval User',
        status: 'active',
        employeeNo: 'EVAL-001',
        email: null,
        title: null,
        source: 'eval',
        syncedAt: new Date(),
      },
    });
    console.log(`eval employee union_id: ${evalUnionId}`);

    let platformGroup = await prisma.aclGroup.findFirst({
      where: { type: 'group', refId: null, name: '平台管理员' },
    });
    if (!platformGroup) {
      platformGroup = await prisma.aclGroup.create({
        data: { type: 'group', refId: null, name: '平台管理员', classification: 1 },
      });
    }
    await prisma.aclGroupMember.deleteMany({
      where: {
        groupId: platformGroup.id,
        subjectType: 'employee',
        subjectId: employee.id,
      },
    });
    await prisma.aclGroupMember.create({
      data: { groupId: platformGroup.id, subjectType: 'employee', subjectId: employee.id },
    });

    let kb = await prisma.knowledgeBase.findFirst({
      where: { ownerDeptId: department.id, name: args.name },
    });
    if (!kb) {
      kb = await prisma.knowledgeBase.create({
        data: {
          name: args.name,
          ownerDeptId: department.id,
          defaultPermission: 'read',
          classification: 1,
          createdBy: employee.id,
        },
      });
      console.log(`created knowledge base ${kb.id}`);
    } else {
      console.log(`reusing knowledge base ${kb.id}`);
    }

    const files = readdirSync(resolve(args.dir))
      .filter((name) => name.endsWith('.md') && name !== 'README.md')
      .sort();
    if (files.length === 0) {
      throw new Error(`no markdown files in ${args.dir}`);
    }

    // P3: evaluation documents need an explicit ACL. The generic eval user is
    // a member of this manual group; permission personas are added by the
    // dedicated permission-case harness.
    const groupName = `EVAL ACL ${args.name}`;
    let group = await prisma.aclGroup.findFirst({
      where: { type: 'group', name: groupName, refId: null },
    });
    if (!group) {
      group = await prisma.aclGroup.create({
        data: { type: 'group', name: groupName, classification: 1 },
      });
    }
    await prisma.aclGroupMember.deleteMany({ where: { groupId: group.id } });
    await prisma.aclGroupMember.create({
      data: { groupId: group.id, subjectType: 'employee', subjectId: employee.id },
    });

    for (const file of files) {
      await uploadFile(args.api, kb.id, join(resolve(args.dir), file), file, group.id);
    }

    // Documents uploaded before P3 have an empty ACL; backfill them so a
    // re-run of eval:prepare does not silently hide the whole corpus.
    await prisma.$executeRaw`
      UPDATE documents
      SET acl_group_ids = ARRAY[${group.id}::uuid]
      WHERE kb_id = ${kb.id}::uuid AND cardinality(acl_group_ids) = 0
    `;
    await prisma.$executeRaw`
      UPDATE chunks
      SET acl_group_ids = ARRAY[${group.id}::uuid]
      WHERE kb_id = ${kb.id}::uuid AND cardinality(acl_group_ids) = 0
    `;
    await prisma.$executeRaw`
      UPDATE embeddings
      SET acl_group_ids = ARRAY[${group.id}::uuid]
      WHERE kb_id = ${kb.id}::uuid AND cardinality(acl_group_ids) = 0
    `;

    console.log(`EVAL_KB_ID=${kb.id}`);
  } finally {
    await app.close();
  }
}

async function uploadFile(api, kbId, path, fileName, aclGroupId) {
  const response = await fetch(`${api}/documents`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-kb-id': kbId,
      'x-union-id': process.env.EVAL_UNION_ID || 'eval-union-001',
      'x-file-name': encodeURIComponent(fileName),
      'x-file-type': 'md',
      'x-classification': '1',
      'x-acl-group-ids': JSON.stringify([aclGroupId]),
    },
    body: readFileSync(path),
  });

  if (response.status === 409) {
    console.log(`skip ${fileName} (already exists)`);
    return;
  }
  if (!response.ok) {
    throw new Error(`${fileName} upload failed: ${response.status} ${await response.text()}`);
  }

  const body = await response.json();
  await waitForDocument(api, body.documentId, fileName);
  console.log(`imported ${fileName}`);
}

async function waitForDocument(api, documentId, fileName) {
  const deadline = Date.now() + POLL_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const response = await fetch(`${api}/documents/${documentId}`, {
      headers: { 'x-union-id': process.env.EVAL_UNION_ID || 'eval-union-001' },
    });
    if (!response.ok) {
      throw new Error(`${fileName} status failed: ${response.status}`);
    }
    const status = await response.json();
    if (status.status === 'completed') {
      return;
    }
    if (status.status === 'failed') {
      throw new Error(`${fileName} ingest failed: ${status.errorCode || 'unknown'}`);
    }
    await delay(POLL_INTERVAL_MS);
  }

  throw new Error(`${fileName} ingest timed out`);
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
