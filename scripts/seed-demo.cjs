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
    await prisma.department.upsert({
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

    const employee = await prisma.employee.upsert({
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

    const kbName = `演示知识库（${KB_ID.slice(-8)}）`;
    await prisma.knowledgeBase.upsert({
      where: { id: KB_ID },
      create: {
        id: KB_ID,
        name: kbName,
        ownerDeptId: DEPT_ID,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employee.id,
      },
      update: { name: kbName },
    });

    const markdown = readFileSync(
      join(__dirname, '..', 'deploy', 'demo', 'employee-handbook.md'),
      'utf8',
    );
    const chunks = chunkText(markdown);
    if (chunks.length === 0) {
      throw new Error('demo document produced no chunks');
    }

    await prisma.document.upsert({
      where: { id: DOCUMENT_ID },
      create: {
        id: DOCUMENT_ID,
        kbId: KB_ID,
        title: '员工手册（演示）',
        sourceUri: 'demo/employee-handbook.md',
        classification: 1,
        aclGroupIds: [],
        derivedFrom: [],
        status: 'completed',
      },
      update: {
        kbId: KB_ID,
        title: '员工手册（演示）',
        sourceUri: 'demo/employee-handbook.md',
        classification: 1,
        aclGroupIds: [],
        status: 'completed',
      },
    });
    await prisma.chunk.deleteMany({ where: { docId: DOCUMENT_ID } });

    for (const [index, content] of chunks.entries()) {
      const chunkId = randomUUID();
      await prisma.chunk.create({
        data: {
          id: chunkId,
          docId: DOCUMENT_ID,
          kbId: KB_ID,
          chunkIndex: index,
          content,
          aclGroupIds: [],
          classification: 1,
        },
      });

      const vector = toVector(await embed(content));
      await prisma.$executeRaw`
        INSERT INTO embeddings (chunk_id, kb_id, dimension, embedding, content, acl_group_ids, classification)
        VALUES (
          ${chunkId}::uuid,
          ${KB_ID}::uuid,
          ${DIMENSION},
          ${vector}::halfvec,
          ${content},
          ${[]}::uuid[],
          1
        )
      `;
    }

    console.log(
      `seeded kb=${KB_ID} union=${UNION_ID} employee=${employee.id} document=${DOCUMENT_ID} chunks=${chunks.length}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`seed failed: ${error.message}`);
  process.exit(1);
});
