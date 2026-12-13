// Seed a demo knowledge base, employee and one embedded document.
// Usage: node scripts/seed-demo.cjs (after migrations)
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

require('dotenv').config({ quiet: true });

const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('../dist/generated/prisma/client');

const KB_ID = process.env.QA_KB_ID;
const UNION_ID = process.env.DEMO_UNION_ID || 'demo-union-001';
const DEPT_ID = '00000000-0000-4000-8000-0000000000c1';
const EMPLOYEE_ID = '00000000-0000-4000-8000-0000000000c2';
const DOCUMENT_ID = '00000000-0000-4000-8000-0000000000c3';
const DIMENSION = Number(process.env.EMBEDDING_DIM || 1024);

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function chunkText(markdown, size = 512) {
  const chunks = [];
  for (let index = 0; index < markdown.length; index += size) {
    const content = markdown.slice(index, index + size).trim();
    if (content.length > 0) {
      chunks.push(content);
    }
  }
  return chunks;
}

function toVector(embedding) {
  return `[${embedding.join(',')}]`;
}

async function embed(text) {
  const baseUrl = required('MODEL_BASE_URL').replace(/\/$/, '');
  const response = await fetch(`${baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${required('MODEL_API_KEY')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: required('EMBEDDING_MODEL'), input: text }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`embedding request failed with status ${response.status}`);
  }

  const body = await response.json();
  const embedding = body.data?.[0]?.embedding;
  if (
    !Array.isArray(embedding) ||
    embedding.length !== DIMENSION ||
    !embedding.every((value) => typeof value === 'number' && Number.isFinite(value))
  ) {
    throw new Error('embedding response is invalid');
  }
  return embedding;
}

async function main() {
  if (!KB_ID) {
    throw new Error('QA_KB_ID is required');
  }
  if (DIMENSION !== 1024) {
    throw new Error('EMBEDDING_DIM must be 1024 for the demo seed');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: required('DATABASE_URL') }),
  });

  try {
    const markdown = readFileSync(
      join(__dirname, '..', 'deploy', 'demo', 'employee-handbook.md'),
      'utf8',
    );
    const chunks = chunkText(markdown);
    if (chunks.length === 0) {
      throw new Error('demo document produced no chunks');
    }

    // Embed before touching the database: a transient gateway failure must not
    // leave the demo document present but with zero chunks/embeddings.
    const preparedChunks = [];
    for (const content of chunks) {
      preparedChunks.push({
        id: randomUUID(),
        content,
        vector: toVector(await embed(content)),
      });
    }

    const employee = await prisma.$transaction(
      async (tx) => {
        await tx.department.upsert({
          where: { id: DEPT_ID },
          create: {
            id: DEPT_ID,
            parentId: null,
            path: `/demo/${DEPT_ID}`,
            name: '演示部门',
            source: 'demo',
            syncedAt: new Date(),
          },
          update: { name: '演示部门', syncedAt: new Date() },
        });

        const ensureRefGroup = async (type, refId, name) => {
          const existing = await tx.aclGroup.findFirst({
            where: { type, refId },
            select: { id: true },
          });
          if (existing) {
            return existing;
          }
          return tx.aclGroup.create({
            data: { type, refId, name, classification: 1 },
            select: { id: true },
          });
        };
        await ensureRefGroup('dept', DEPT_ID, '演示部门');
        const subtreeGroup = await ensureRefGroup('dept_subtree', DEPT_ID, '演示部门（含子部门）');

        const demoEmployee = await tx.employee.upsert({
          where: { id: EMPLOYEE_ID },
          create: {
            id: EMPLOYEE_ID,
            unionId: UNION_ID,
            name: '演示员工',
            status: 'active',
            employeeNo: 'DEMO-001',
            email: null,
            title: '员工',
            source: 'demo',
            syncedAt: new Date(),
          },
          update: {
            unionId: UNION_ID,
            name: '演示员工',
            status: 'active',
            syncedAt: new Date(),
          },
        });

        await tx.employeeDepartment.upsert({
          where: { employeeId_deptId: { employeeId: demoEmployee.id, deptId: DEPT_ID } },
          create: { employeeId: demoEmployee.id, deptId: DEPT_ID, isPrimary: true },
          update: { isPrimary: true },
        });

        // The demo employee is also the platform admin so the upload CLI
        // works out of the box after T-036.
        let platformGroup = await tx.aclGroup.findFirst({
          where: { type: 'group', refId: null, name: '平台管理员' },
          select: { id: true },
        });
        if (!platformGroup) {
          platformGroup = await tx.aclGroup.create({
            data: { type: 'group', refId: null, name: '平台管理员', classification: 1 },
            select: { id: true },
          });
        }
        await tx.aclGroupMember.upsert({
          where: {
            groupId_subjectType_subjectId: {
              groupId: platformGroup.id,
              subjectType: 'employee',
              subjectId: demoEmployee.id,
            },
          },
          create: {
            groupId: platformGroup.id,
            subjectType: 'employee',
            subjectId: demoEmployee.id,
          },
          update: {},
        });

        // Give the demo employee read access to the demo department subtree so
        // the web/Feishu Q&A demo can retrieve the seeded documents.
        await tx.aclGroupMember.upsert({
          where: {
            groupId_subjectType_subjectId: {
              groupId: subtreeGroup.id,
              subjectType: 'employee',
              subjectId: demoEmployee.id,
            },
          },
          create: {
            groupId: subtreeGroup.id,
            subjectType: 'employee',
            subjectId: demoEmployee.id,
          },
          update: {},
        });

        const kbName = `演示知识库（${KB_ID.slice(-8)}）`;
        await tx.knowledgeBase.upsert({
          where: { id: KB_ID },
          create: {
            id: KB_ID,
            name: kbName,
            ownerDeptId: DEPT_ID,
            defaultPermission: 'read',
            classification: 1,
            createdBy: demoEmployee.id,
          },
          update: { name: kbName },
        });

        await tx.document.upsert({
          where: { id: DOCUMENT_ID },
          create: {
            id: DOCUMENT_ID,
            kbId: KB_ID,
            title: '员工手册（演示）',
            sourceUri: 'demo/employee-handbook.md',
            classification: 1,
            aclGroupIds: [subtreeGroup.id],
            derivedFrom: [],
            status: 'completed',
          },
          update: {
            kbId: KB_ID,
            title: '员工手册（演示）',
            sourceUri: 'demo/employee-handbook.md',
            classification: 1,
            aclGroupIds: [subtreeGroup.id],
            status: 'completed',
          },
        });
        await tx.chunk.deleteMany({ where: { docId: DOCUMENT_ID } });

        for (const [index, chunk] of preparedChunks.entries()) {
          await tx.chunk.create({
            data: {
              id: chunk.id,
              docId: DOCUMENT_ID,
              kbId: KB_ID,
              chunkIndex: index,
              content: chunk.content,
              aclGroupIds: [subtreeGroup.id],
              classification: 1,
            },
          });
          await tx.$executeRaw`
            INSERT INTO embeddings (chunk_id, kb_id, dimension, embedding, content, acl_group_ids, classification)
            VALUES (
              ${chunk.id}::uuid,
              ${KB_ID}::uuid,
              ${DIMENSION},
              ${chunk.vector}::halfvec,
              ${chunk.content},
              ${[subtreeGroup.id]}::uuid[],
              1
            )
          `;
        }

        return { employee: demoEmployee, subtreeGroupId: subtreeGroup.id };
      },
      { timeout: 15_000 },
    );

    console.log(
      `seeded kb=${KB_ID} union=${UNION_ID} employee=${employee.employee.id} acl_group=${employee.subtreeGroupId} document=${DOCUMENT_ID} chunks=${chunks.length}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`seed failed: ${error.message}`);
  process.exit(1);
});
