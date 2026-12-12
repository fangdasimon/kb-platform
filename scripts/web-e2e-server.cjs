#!/usr/bin/env node
// Deterministic fixture API for the Playwright admin-console E2E suite.
// Seeds employees/KBs/documents/audit rows (no model calls), then starts the
// built API on port 3100 with dev auth over HTTP. Playwright's webServer runs
// this script; CI provides Postgres and Redis services.
require('dotenv').config({ quiet: true });

const { spawn } = require('node:child_process');
const { join } = require('node:path');

const fixtures = require('../test/fixtures/ui-e2e.json');

const ROOT = join(__dirname, '..');
const PORT = 3100;

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

// Keep E2E sessions/queue isolated from the local dev worker (Redis DB 0).
function testRedisUrl() {
  const url = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0');
  url.pathname = '/1';
  return url.toString();
}

async function deleteStorageObjects(keys) {
  if (keys.length === 0) {
    return;
  }
  const { DeleteObjectCommand, S3Client } = require('@aws-sdk/client-s3');
  const client = new S3Client({
    endpoint: required('S3_ENDPOINT'),
    region: process.env.S3_REGION ?? 'us-east-1',
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    credentials: {
      accessKeyId: required('S3_ACCESS_KEY_ID'),
      secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
    },
  });
  try {
    for (const key of keys) {
      await client
        .send(new DeleteObjectCommand({ Bucket: required('S3_BUCKET'), Key: key }))
        .catch(() => undefined);
    }
  } finally {
    client.destroy();
  }
}

async function ensureGroup(prisma, type, name) {
  const existing = await prisma.aclGroup.findFirst({
    where: { type, refId: null, name },
    select: { id: true },
  });
  if (existing) {
    return existing.id;
  }
  const created = await prisma.aclGroup.create({
    data: { type, refId: null, name, classification: 1 },
    select: { id: true },
  });
  return created.id;
}

async function seed() {
  const { PrismaPg } = require('@prisma/adapter-pg');
  const { PrismaClient } = require('../dist/generated/prisma/client');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: required('DATABASE_URL') }),
  });

  try {
    const now = new Date();
    const { departments, employees, unions, subtreeGroups, kbs, documents, names } = fixtures;

    // Remove KBs created by previous browser runs, including any chunks the
    // local worker produced from the uploaded fixture document.
    const staleKbs = await prisma.knowledgeBase.findMany({
      where: { name: { startsWith: 'UI E2E ' } },
      select: { id: true },
    });
    const staleStorageKeys = [];
    for (const stale of staleKbs) {
      const staleDocs = await prisma.document.findMany({
        where: { kbId: stale.id },
        select: { id: true, sourceUri: true },
      });
      const docIds = staleDocs.map((document) => document.id);
      for (const document of staleDocs) {
        if (document.sourceUri.startsWith('documents/')) {
          staleStorageKeys.push(document.sourceUri);
        }
      }
      if (docIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { resourceId: { in: docIds } } });
        await prisma.embedding.deleteMany({ where: { kbId: stale.id } });
        await prisma.chunk.deleteMany({ where: { kbId: stale.id } });
        await prisma.document.deleteMany({ where: { kbId: stale.id } });
      }
      await prisma.auditLog.deleteMany({ where: { resourceId: stale.id } });
      await prisma.knowledgeBase.delete({ where: { id: stale.id } });
    }
    await deleteStorageObjects(staleStorageKeys);

    for (const [id, name, path] of [
      [departments.primary, names.departmentPrimary, '/ui-e2e-primary'],
      [departments.other, names.departmentOther, '/ui-e2e-other'],
    ]) {
      await prisma.department.upsert({
        where: { id },
        create: { id, name, path, source: 'ui-e2e', syncedAt: now },
        update: { name, path, source: 'ui-e2e', syncedAt: now },
      });
    }

    const platformGroupId = await ensureGroup(prisma, 'group', '平台管理员');
    const knowledgeGroupId = await ensureGroup(prisma, 'group', '知识管理员');

    for (const [id, unionId, name, employeeNo, deptId] of [
      [employees.admin, unions.admin, 'UI 平台管理员', 'UI-E2E-ADMIN', departments.primary],
      [employees.kbAdmin, unions.kbAdmin, 'UI 知识管理员', 'UI-E2E-KB-ADMIN', departments.primary],
      [employees.employee, unions.employee, 'UI 普通员工', 'UI-E2E-EMPLOYEE', departments.primary],
    ]) {
      await prisma.employee.upsert({
        where: { id },
        create: {
          id,
          unionId,
          name,
          status: 'active',
          employeeNo,
          source: 'ui-e2e',
          syncedAt: now,
        },
        update: { unionId, name, status: 'active', syncedAt: now },
      });
      await prisma.employeeDepartment.upsert({
        where: { employeeId_deptId: { employeeId: id, deptId } },
        create: { employeeId: id, deptId, isPrimary: true },
        update: { isPrimary: true },
      });
    }

    await prisma.aclGroupMember.deleteMany({
      where: {
        subjectType: 'employee',
        subjectId: { in: [employees.admin, employees.kbAdmin, employees.employee] },
      },
    });
    await prisma.aclGroupMember.createMany({
      data: [
        { groupId: platformGroupId, subjectType: 'employee', subjectId: employees.admin },
        { groupId: knowledgeGroupId, subjectType: 'employee', subjectId: employees.kbAdmin },
      ],
    });

    for (const [id, name, refId] of [
      [subtreeGroups.primary, names.departmentPrimary, departments.primary],
      [subtreeGroups.other, names.departmentOther, departments.other],
    ]) {
      await prisma.aclGroup.upsert({
        where: { id },
        create: { id, type: 'dept_subtree', refId, name, classification: 1 },
        update: { type: 'dept_subtree', refId, name, classification: 1 },
      });
    }

    for (const [id, name, ownerDeptId] of [
      [kbs.primary, names.kbPrimary, departments.primary],
      [kbs.other, names.kbOther, departments.other],
    ]) {
      await prisma.knowledgeBase.upsert({
        where: { id },
        create: {
          id,
          name,
          ownerDeptId,
          defaultPermission: 'read',
          classification: 1,
          aclGroupIds: [],
          createdBy: employees.admin,
        },
        update: {
          name,
          ownerDeptId,
          defaultPermission: 'read',
          classification: 1,
          aclGroupIds: [],
          createdBy: employees.admin,
        },
      });
    }

    for (const [id, title, classification] of [
      [documents.readable, names.docReadable, 1],
      [documents.restricted, names.docRestricted, 2],
    ]) {
      await prisma.document.upsert({
        where: { id },
        create: {
          id,
          kbId: kbs.primary,
          title,
          sourceUri: `ui-e2e/${id}.md`,
          classification,
          aclGroupIds: [subtreeGroups.primary],
          derivedFrom: [],
          status: 'completed',
        },
        update: {
          kbId: kbs.primary,
          title,
          classification,
          aclGroupIds: [subtreeGroups.primary],
          status: 'completed',
        },
      });
    }

    await prisma.auditLog.deleteMany({
      where: {
        action: fixtures.auditAction,
        resourceId: { in: [documents.readable, documents.restricted] },
      },
    });
    await prisma.auditLog.createMany({
      data: [
        {
          actorId: employees.admin,
          action: fixtures.auditAction,
          resourceType: 'document',
          resourceId: documents.readable,
          result: 'allowed',
          createdAt: new Date(now.getTime() - 60_000),
        },
        {
          actorId: employees.admin,
          action: fixtures.auditAction,
          resourceType: 'document',
          resourceId: documents.restricted,
          result: 'denied',
          reason: 'CLASSIFICATION_TOO_LOW',
          createdAt: new Date(now.getTime() - 120_000),
        },
      ],
    });
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  await seed();
  const child = spawn(process.execPath, ['dist/main.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(PORT),
      SERVICE_NAME: 'kb-ui-e2e',
      REDIS_URL: testRedisUrl(),
      AUTH_DEV_MODE: 'true',
      SESSION_COOKIE_SECURE: 'false',
      TRUST_PROXY: '',
      RATE_LIMIT_ENABLED: 'false',
      FEISHU_ENABLED: 'false',
      ORG_SYNC_ENABLED: 'false',
      RETENTION_CLEANUP_ENABLED: 'false',
      LOG_LEVEL: 'warn',
    },
    stdio: 'inherit',
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => child.kill(signal));
  }
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
}

main().catch((error) => {
  console.error(`ui-e2e server failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
