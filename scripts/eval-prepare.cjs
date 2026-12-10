// Creates a dedicated evaluation KB and imports docs/evals/fixtures/corpus.
// Usage: pnpm eval:prepare [--api http://127.0.0.1:3000] [--name "P3 Eval Corpus"] [--dir <path>]
// When <dir>/acl.json exists, each document gets the ACL of its owning
// department(s) and the personas in docs/evals/personas.json are synced.
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

require('dotenv').config({ quiet: true });

const DEFAULT_API = 'http://127.0.0.1:3000';
const DEFAULT_NAME = 'P2 Eval Corpus';
const DEFAULT_DIR = 'docs/evals/fixtures/corpus';
const PERSONAS_PATH = 'docs/evals/personas.json';
const POLL_INTERVAL_MS = 500;
const POLL_TIMEOUT_MS = 180_000;
const PLATFORM_ADMIN_GROUP = '平台管理员';
const DOC_CODE_PATTERN = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{3})\b/;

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

function slugFor(name) {
  return `eval-${name.replace(/[^\p{L}\p{N}]+/gu, '-')}`;
}

async function ensureDepartment(prisma, parentId, name) {
  const path = `/eval/${slugFor(name)}`;
  const existing = await prisma.department.findUnique({ where: { path } });
  if (existing) {
    return existing;
  }
  return prisma.department.create({
    data: { parentId, path, name, source: 'eval', syncedAt: new Date() },
  });
}

async function ensureRefGroup(prisma, type, refId, name) {
  const existing = await prisma.aclGroup.findFirst({ where: { type, refId } });
  if (existing) {
    return existing;
  }
  return prisma.aclGroup.create({
    data: { type, refId, name, classification: 1 },
  });
}

async function ensurePersonas(prisma, baseDepartmentId, aclMap, visibilityGroupId) {
  const personaMap = existsSync(PERSONAS_PATH)
    ? JSON.parse(readFileSync(PERSONAS_PATH, 'utf8'))
    : { 'employee:any': process.env.EVAL_UNION_ID || 'eval-union-001' };
  const roleDepartments = Object.keys(personaMap)
    .filter((role) => role.startsWith('employee:') && role !== 'employee:any')
    .map((role) => role.slice('employee:'.length));
  const departmentNames = [...new Set([...Object.values(aclMap).flat(), ...roleDepartments])]
    .filter((name) => name !== '全员')
    .sort();
  const departments = new Map();
  for (const name of departmentNames) {
    const department = await ensureDepartment(prisma, baseDepartmentId, name);
    const subtree = await ensureRefGroup(
      prisma,
      'dept_subtree',
      department.id,
      `${name}（含子部门）`,
    );
    departments.set(name, { department, subtree });
  }

  let platformGroup = await prisma.aclGroup.findFirst({
    where: { type: 'group', refId: null, name: PLATFORM_ADMIN_GROUP },
  });
  if (!platformGroup) {
    platformGroup = await prisma.aclGroup.create({
      data: { type: 'group', refId: null, name: PLATFORM_ADMIN_GROUP, classification: 1 },
    });
  }
  let companyGroup = await prisma.aclGroup.findFirst({
    where: { type: 'group', refId: null, name: 'EVAL 全员' },
  });
  if (!companyGroup) {
    companyGroup = await prisma.aclGroup.create({
      data: { type: 'group', refId: null, name: 'EVAL 全员', classification: 1 },
    });
  }

  const personas = new Map();
  let index = 1;
  for (const [role, unionId] of Object.entries(personaMap)) {
    const isLeaver = role.startsWith('leaver:');
    const isContractor = role === 'contractor';
    const employeeNo = `EVAL-P${String(index).padStart(2, '0')}`;
    index += 1;

    const existing = await prisma.employee.findUnique({
      where: { unionId },
      select: { id: true },
    });
    const employee = existing
      ? await prisma.employee.update({
          where: { id: existing.id },
          data: {
            name: `Eval ${role}`,
            status: isLeaver ? 'left' : 'active',
            source: 'eval',
            syncedAt: new Date(),
          },
        })
      : await prisma.employee.create({
          data: {
            unionId,
            name: `Eval ${role}`,
            status: isLeaver ? 'left' : 'active',
            employeeNo,
            email: null,
            title: null,
            source: 'eval',
            syncedAt: new Date(),
          },
        });

    await prisma.employeeDepartment.deleteMany({ where: { employeeId: employee.id } });
    let memberships = [];
    if (role === 'employee:any') {
      memberships = [...departments.values()].map((entry, position) => ({
        employeeId: employee.id,
        deptId: entry.department.id,
        isPrimary: position === 0,
      }));
    } else if (role.startsWith('employee:')) {
      const departmentName = role.slice('employee:'.length);
      const entry = departments.get(departmentName);
      if (!entry) {
        throw new Error(`no department fixture for role ${role}`);
      }
      memberships = [{ employeeId: employee.id, deptId: entry.department.id, isPrimary: true }];
    }
    if (memberships.length > 0) {
      await prisma.employeeDepartment.createMany({ data: memberships });
    }

    await prisma.aclGroupMember.deleteMany({
      where: {
        subjectType: 'employee',
        subjectId: employee.id,
        groupId: {
          in: visibilityGroupId
            ? [platformGroup.id, companyGroup.id, visibilityGroupId]
            : [platformGroup.id, companyGroup.id],
        },
      },
    });
    if (role === 'employee:any') {
      await prisma.aclGroupMember.create({
        data: {
          groupId: platformGroup.id,
          subjectType: 'employee',
          subjectId: employee.id,
        },
      });
    }
    if (!isContractor && !isLeaver) {
      await prisma.aclGroupMember.create({
        data: {
          groupId: visibilityGroupId ?? companyGroup.id,
          subjectType: 'employee',
          subjectId: employee.id,
        },
      });
    }
    if (isContractor) {
      // Active employee with no departments/groups: every document is denied.
    }

    personas.set(role, { unionId, employeeId: employee.id });
  }

  return {
    personas,
    departments,
    companyGroupId: visibilityGroupId ? null : companyGroup.id,
  };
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

    const aclPath = join(resolve(args.dir), 'acl.json');
    const aclMap = existsSync(aclPath) ? JSON.parse(readFileSync(aclPath, 'utf8')) : null;

    const personaMap = existsSync(PERSONAS_PATH)
      ? JSON.parse(readFileSync(PERSONAS_PATH, 'utf8'))
      : {};
    const adminUnionId = personaMap['employee:any'] ?? process.env.EVAL_UNION_ID ?? 'eval-all-001';
    const admin = await prisma.employee.upsert({
      where: { unionId: adminUnionId },
      update: { status: 'active' },
      create: {
        unionId: adminUnionId,
        name: 'Eval Admin',
        status: 'active',
        employeeNo: 'EVAL-ADMIN',
        email: null,
        title: null,
        source: 'eval',
        syncedAt: new Date(),
      },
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
          createdBy: admin.id,
        },
      });
      console.log(`created knowledge base ${kb.id}`);
    } else {
      console.log(`reusing knowledge base ${kb.id}`);
    }

    let fallbackGroup = await prisma.aclGroup.findFirst({
      where: { type: 'group', refId: null, name: `EVAL ACL ${args.name}` },
    });
    if (!fallbackGroup) {
      fallbackGroup = await prisma.aclGroup.create({
        data: { type: 'group', refId: null, name: `EVAL ACL ${args.name}`, classification: 1 },
      });
    }
    await prisma.aclGroupMember.deleteMany({
      where: { groupId: fallbackGroup.id, subjectType: 'employee', subjectId: admin.id },
    });
    await prisma.aclGroupMember.create({
      data: { groupId: fallbackGroup.id, subjectType: 'employee', subjectId: admin.id },
    });

    const setup = await ensurePersonas(
      prisma,
      department.id,
      aclMap ?? {},
      aclMap ? null : fallbackGroup.id,
    );
    const personas = setup.personas;
    const departmentsByName = setup.departments;
    const companyGroupId = setup.companyGroupId;

    const files = readdirSync(resolve(args.dir))
      .filter((name) => name.endsWith('.md') && name !== 'README.md')
      .sort();
    if (files.length === 0) {
      throw new Error(`no markdown files in ${args.dir}`);
    }

    for (const file of files) {
      const code = DOC_CODE_PATTERN.exec(file)?.[1];
      const groupIds =
        aclMap && code ? groupIdsFor(aclMap[code], departmentsByName, companyGroupId) : null;
      await uploadFile(
        args.api,
        kb.id,
        join(resolve(args.dir), file),
        file,
        groupIds?.length ? groupIds : [fallbackGroup.id],
        adminUnionId,
      );
    }

    // Backfill existing docs/uploads so a rerun fixes ACLs for every document.
    const documents = await prisma.document.findMany({
      where: { kbId: kb.id },
      select: { id: true, title: true },
    });
    for (const document of documents) {
      const code = DOC_CODE_PATTERN.exec(document.title)?.[1];
      const groupIds =
        aclMap && code ? groupIdsFor(aclMap[code], departmentsByName, companyGroupId) : null;
      const aclGroupIds = groupIds?.length ? groupIds : [fallbackGroup.id];
      await prisma.$executeRaw`
        UPDATE documents SET acl_group_ids = ${aclGroupIds}::uuid[] WHERE id = ${document.id}::uuid
      `;
      await prisma.$executeRaw`
        UPDATE chunks SET acl_group_ids = ${aclGroupIds}::uuid[] WHERE doc_id = ${document.id}::uuid
      `;
      await prisma.$executeRaw`
        UPDATE embeddings SET acl_group_ids = ${aclGroupIds}::uuid[]
        WHERE chunk_id IN (SELECT id FROM chunks WHERE doc_id = ${document.id}::uuid)
      `;
    }

    if (personas) {
      for (const [role, persona] of personas) {
        console.log(`persona ${role}: union_id=${persona.unionId} employee=${persona.employeeId}`);
      }
    }
    console.log(`EVAL_KB_ID=${kb.id}`);
  } finally {
    await app.close();
  }
}

function groupIdsFor(departmentNames, departmentsByName, companyGroupId) {
  if (!departmentNames) {
    return null;
  }
  return departmentNames
    .map((name) => (name === '全员' ? companyGroupId : departmentsByName.get(name)?.subtree.id))
    .filter((id) => Boolean(id));
}

async function uploadFile(api, kbId, path, fileName, aclGroupIds, unionId) {
  const response = await fetch(`${api}/documents`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-kb-id': kbId,
      'x-union-id': unionId,
      'x-file-name': encodeURIComponent(fileName),
      'x-file-type': 'md',
      'x-classification': '1',
      'x-acl-group-ids': JSON.stringify(aclGroupIds),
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
  await waitForDocument(api, body.documentId, fileName, unionId);
  console.log(`imported ${fileName}`);
}

async function waitForDocument(api, documentId, fileName, unionId) {
  const deadline = Date.now() + POLL_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const response = await fetch(`${api}/documents/${documentId}`, {
      headers: { 'x-union-id': unionId },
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
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error(`document ${documentId} did not finish within ${POLL_TIMEOUT_MS}ms`);
}

main().catch((error) => {
  console.error(`eval prepare failed: ${error.message}`);
  process.exit(1);
});
