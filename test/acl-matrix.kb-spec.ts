import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import { EMBEDDING_PROVIDER } from '../src/infrastructure/model/embedding-provider.port';
import { AclModule } from '../src/modules/acl/acl.module';
import { AclService } from '../src/modules/acl/acl.service';
import type { UserAccess } from '../src/modules/acl/acl.types';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import {
  RETRIEVAL_REPOSITORY,
  type RetrievalRepository,
} from '../src/modules/retrieval/retrieval.repository';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

/**
 * T-047 matrix: 4 roles × 4 document scopes × 3 classification levels = 48.
 * Every cell checks the decision function and all retrieval paths (vector,
 * BM25, parent chunk). Expectations follow SPEC §3.3 exactly:
 * allowed = group intersection AND clearance >= document classification.
 */

const SOURCE = 'acl-matrix-test';
const KB_ID = '00000000-0000-4000-8000-00000000c0b1';
const ROOT_DEPT = '00000000-0000-4000-8000-00000000c0d0';
const HR_DEPT = '00000000-0000-4000-8000-00000000c0d1';
const RD_DEPT = '00000000-0000-4000-8000-00000000c0d2';
const ALL_EMPLOYEE = '00000000-0000-4000-8000-00000000c0e1';
const HR_EMPLOYEE = '00000000-0000-4000-8000-00000000c0e2';
const HR_CONF_EMPLOYEE = '00000000-0000-4000-8000-00000000c0e3';
const RD_EMPLOYEE = '00000000-0000-4000-8000-00000000c0e4';
const ALL_GROUP = '00000000-0000-4000-8000-00000000c0f1';
const HR_DEPT_GROUP = '00000000-0000-4000-8000-00000000c0f2';
const HR_SUBTREE = '00000000-0000-4000-8000-00000000c0f3';
const RD_DEPT_GROUP = '00000000-0000-4000-8000-00000000c0f4';
const RD_SUBTREE = '00000000-0000-4000-8000-00000000c0f5';
const HR_CONF_GROUP = '00000000-0000-4000-8000-00000000c0f6';

const LEVELS = [0, 1, 2] as const;

interface Role {
  key: string;
  unionId: string;
  employeeId: string;
  label: string;
  groups: string[];
  clearance: number;
}

const ROLES: Role[] = [
  {
    key: 'all',
    unionId: 'matrix-all',
    employeeId: ALL_EMPLOYEE,
    label: '全员员工（密级 0）',
    groups: [ALL_GROUP],
    clearance: 0,
  },
  {
    key: 'hr',
    unionId: 'matrix-hr',
    employeeId: HR_EMPLOYEE,
    label: 'HR 员工（密级 1）',
    groups: [ALL_GROUP, HR_DEPT_GROUP, HR_SUBTREE],
    clearance: 1,
  },
  {
    key: 'hr-conf',
    unionId: 'matrix-hr-conf',
    employeeId: HR_CONF_EMPLOYEE,
    label: 'HR 机密员工（密级 2）',
    groups: [ALL_GROUP, HR_DEPT_GROUP, HR_SUBTREE, HR_CONF_GROUP],
    clearance: 2,
  },
  {
    key: 'rd',
    unionId: 'matrix-rd',
    employeeId: RD_EMPLOYEE,
    label: 'RD 员工（密级 1）',
    groups: [ALL_GROUP, RD_DEPT_GROUP, RD_SUBTREE],
    clearance: 1,
  },
];

interface DocScope {
  key: string;
  label: string;
  groups: string[];
}

const SCOPES: DocScope[] = [
  { key: 'all', label: '全员制度', groups: [ALL_GROUP] },
  { key: 'hr', label: 'HR 制度', groups: [HR_SUBTREE] },
  { key: 'rd', label: 'RD 制度', groups: [RD_SUBTREE] },
  { key: 'hr-conf', label: 'HR 机密制度', groups: [HR_CONF_GROUP] },
];

/** Multi-group document: visible to the union of the HR and RD subtrees. */
const MULTI_SCOPE: DocScope = {
  key: 'multi',
  label: 'HR+RD 协作制度',
  groups: [HR_SUBTREE, RD_SUBTREE],
};

interface MatrixDocument {
  id: string;
  kbId: string;
  title: string;
  classification: number;
  aclGroupIds: string[];
}

function fixedEmbedding(): number[] {
  const vector = new Array<number>(1024).fill(0);
  vector[0] = 1;
  return vector;
}

function expectsAllowed(role: Role, document: MatrixDocument): boolean {
  const groupMatched = document.aclGroupIds.some((groupId) => role.groups.includes(groupId));
  return groupMatched && role.clearance >= document.classification;
}

describe('T-047 ACL matrix: 4 roles × 4 documents × 3 classifications', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let acl: AclService;
  let retrieval: RetrievalService;
  let retrievalRepository: RetrievalRepository;
  const access = new Map<string, UserAccess>();
  const documents = new Map<string, MatrixDocument>();

  function documentKey(scopeKey: string, level: number): string {
    return `${scopeKey}:${level}`;
  }

  async function cleanup(): Promise<void> {
    await prisma.document.deleteMany({ where: { kbId: KB_ID } });
    await prisma.knowledgeBase.deleteMany({ where: { id: KB_ID } });
    await prisma.aclGroupMember.deleteMany({
      where: { subjectId: { in: ROLES.map((role) => role.employeeId) } },
    });
    await prisma.aclGroup.deleteMany({
      where: {
        id: {
          in: [ALL_GROUP, HR_DEPT_GROUP, HR_SUBTREE, RD_DEPT_GROUP, RD_SUBTREE, HR_CONF_GROUP],
        },
      },
    });
    await prisma.employeeDepartment.deleteMany({
      where: { employeeId: { in: ROLES.map((role) => role.employeeId) } },
    });
    await prisma.employee.deleteMany({
      where: { id: { in: ROLES.map((role) => role.employeeId) } },
    });
    for (const id of [HR_DEPT, RD_DEPT]) {
      await prisma.department.updateMany({ where: { id }, data: { parentId: null } });
    }
    await prisma.department.deleteMany({ where: { id: { in: [HR_DEPT, RD_DEPT] } } });
    await prisma.department.deleteMany({ where: { id: ROOT_DEPT } });
  }

  async function seedDocument(scope: DocScope, level: number): Promise<MatrixDocument> {
    const id = randomUUID();
    const title = `${scope.label} L${level}`;
    const document: MatrixDocument = {
      id,
      kbId: KB_ID,
      title,
      classification: level,
      aclGroupIds: scope.groups,
    };

    await prisma.document.create({
      data: {
        id,
        kbId: KB_ID,
        title,
        sourceUri: `acl-matrix-test/${id}`,
        classification: level,
        aclGroupIds: scope.groups,
        status: 'completed',
      },
    });
    const parentId = randomUUID();
    const childId = randomUUID();
    await prisma.chunk.createMany({
      data: [
        {
          id: parentId,
          docId: id,
          kbId: KB_ID,
          parentId: null,
          chunkIndex: 0,
          content: `# ${title}`,
          aclGroupIds: scope.groups,
          classification: level,
        },
        {
          id: childId,
          docId: id,
          kbId: KB_ID,
          parentId,
          chunkIndex: 1,
          content: `${title}：年假规定`,
          aclGroupIds: scope.groups,
          classification: level,
        },
      ],
    });
    await retrieval.indexChunk({
      chunkId: childId,
      kbId: KB_ID,
      content: `${title}：年假规定`,
      aclGroupIds: scope.groups,
      classification: level,
    });
    return document;
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, EmbeddingModule, RetrievalModule, AclModule],
    })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({
        embed: () => Promise.resolve(fixedEmbedding()),
        embedBatch: (texts: string[]) => Promise.resolve(texts.map(() => fixedEmbedding())),
      })
      .compile();

    prisma = moduleRef.get(PrismaService);
    acl = moduleRef.get(AclService);
    retrieval = moduleRef.get(RetrievalService);
    retrievalRepository = moduleRef.get(RETRIEVAL_REPOSITORY);

    await cleanup();

    await prisma.department.createMany({
      data: [
        {
          id: ROOT_DEPT,
          parentId: null,
          path: '/acl-matrix-root',
          name: 'Root',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_DEPT,
          parentId: ROOT_DEPT,
          path: '/acl-matrix-root/hr',
          name: '人力资源部',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD_DEPT,
          parentId: ROOT_DEPT,
          path: '/acl-matrix-root/rd',
          name: '研发部',
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employee.createMany({
      data: ROLES.map((role, index) => ({
        id: role.employeeId,
        unionId: role.unionId,
        name: role.label,
        status: 'active',
        employeeNo: `MATRIX-00${index + 1}`,
        email: null,
        title: null,
        source: SOURCE,
        syncedAt: new Date(),
      })),
    });
    await prisma.employeeDepartment.createMany({
      data: [
        { employeeId: HR_EMPLOYEE, deptId: HR_DEPT, isPrimary: true },
        { employeeId: HR_CONF_EMPLOYEE, deptId: HR_DEPT, isPrimary: true },
        { employeeId: RD_EMPLOYEE, deptId: RD_DEPT, isPrimary: true },
      ],
    });
    await prisma.aclGroup.createMany({
      data: [
        { id: ALL_GROUP, type: 'group', refId: null, name: 'ACL Matrix 全员', classification: 0 },
        {
          id: HR_DEPT_GROUP,
          type: 'dept',
          refId: HR_DEPT,
          name: '人力资源部',
          classification: 1,
        },
        {
          id: HR_SUBTREE,
          type: 'dept_subtree',
          refId: HR_DEPT,
          name: '人力资源部（含子部门）',
          classification: 1,
        },
        { id: RD_DEPT_GROUP, type: 'dept', refId: RD_DEPT, name: '研发部', classification: 1 },
        {
          id: RD_SUBTREE,
          type: 'dept_subtree',
          refId: RD_DEPT,
          name: '研发部（含子部门）',
          classification: 1,
        },
        {
          id: HR_CONF_GROUP,
          type: 'group',
          refId: null,
          name: 'ACL Matrix HR 机密组',
          classification: 2,
        },
      ],
    });
    await prisma.aclGroupMember.createMany({
      data: [
        ...ROLES.map((role) => ({
          groupId: ALL_GROUP,
          subjectType: 'employee',
          subjectId: role.employeeId,
        })),
        { groupId: HR_CONF_GROUP, subjectType: 'employee', subjectId: HR_CONF_EMPLOYEE },
      ],
    });
    await prisma.knowledgeBase.create({
      data: {
        id: KB_ID,
        name: 'ACL 矩阵测试库',
        ownerDeptId: HR_DEPT,
        defaultPermission: 'read',
        classification: 2,
        createdBy: HR_EMPLOYEE,
      },
    });

    for (const scope of SCOPES) {
      for (const level of LEVELS) {
        documents.set(documentKey(scope.key, level), await seedDocument(scope, level));
      }
    }
    documents.set(documentKey(MULTI_SCOPE.key, 1), await seedDocument(MULTI_SCOPE, 1));

    for (const role of ROLES) {
      const roleAccess = await acl.getUserAccessByUnionId(role.unionId);
      if (!roleAccess) {
        throw new Error(`missing matrix employee ${role.unionId}`);
      }
      access.set(role.key, roleAccess);
    }
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('builds the intended four roles and clearances', () => {
    for (const role of ROLES) {
      const roleAccess = access.get(role.key)!;
      expect({
        status: roleAccess.status,
        clearance: roleAccess.clearance,
        groups: new Set(roleAccess.groups.map((group) => group.id)),
      }).toEqual({
        status: 'active',
        clearance: role.clearance,
        groups: new Set(role.groups),
      });
    }
  });

  for (const role of ROLES) {
    for (const scope of SCOPES) {
      for (const level of LEVELS) {
        const groupMatched = scope.groups.some((groupId) => role.groups.includes(groupId));
        const titleExpected = groupMatched && role.clearance >= level;

        it(`${role.key} × ${scope.key} × class ${level} → ${titleExpected ? 'allow' : 'deny'}`, async () => {
          const roleAccess = access.get(role.key)!;
          const target = documents.get(documentKey(scope.key, level));
          if (!target) {
            throw new Error(`missing matrix document ${scope.key}/${level}`);
          }
          const scopeForUser = acl.toRetrievalScope(roleAccess);
          const allowed = expectsAllowed(role, target);

          const decision = acl.canReadDocument(roleAccess, target);
          expect(decision.allowed).toBe(allowed);
          if (!allowed) {
            const codes = decision.reasons.map((reason) => reason.code);
            const userGroupMatched = target.aclGroupIds.some((groupId) =>
              roleAccess.groups.some((group) => group.id === groupId),
            );
            if (!userGroupMatched) {
              expect(codes).toContain('ACL_GROUP_MISMATCH');
            }
            if (roleAccess.clearance < target.classification) {
              expect(codes).toContain('CLASSIFICATION_TOO_LOW');
            }
          } else {
            expect(decision.reasons).toEqual([]);
          }

          const vector = await retrieval.search('年假', KB_ID, 50, scopeForUser);
          expect(vector.some((row) => row.documentId === target.id)).toBe(allowed);

          const keyword = await retrieval.searchKeyword('年假', KB_ID, 50, scopeForUser, 0);
          expect(keyword.some((row) => row.documentId === target.id)).toBe(allowed);

          const parents = await retrievalRepository.findDocumentChunks([target.id], scopeForUser);
          expect(parents.length > 0).toBe(allowed);
        });
      }
    }
  }

  for (const role of ROLES) {
    const multiExpected =
      MULTI_SCOPE.groups.some((groupId) => role.groups.includes(groupId)) && role.clearance >= 1;
    it(`multi-group doc (HR+RD) × ${role.key} → ${multiExpected ? 'allow' : 'deny'}`, async () => {
      const roleAccess = access.get(role.key)!;
      const target = documents.get(documentKey(MULTI_SCOPE.key, 1));
      if (!target) {
        throw new Error('missing multi-group matrix document');
      }
      const scopeForUser = acl.toRetrievalScope(roleAccess);
      const allowed = expectsAllowed(role, target);
      expect(allowed).toBe(multiExpected);

      expect(acl.canReadDocument(roleAccess, target).allowed).toBe(allowed);
      const vector = await retrieval.search('年假', KB_ID, 50, scopeForUser);
      expect(vector.some((row) => row.documentId === target.id)).toBe(allowed);
      const keyword = await retrieval.searchKeyword('年假', KB_ID, 50, scopeForUser, 0);
      expect(keyword.some((row) => row.documentId === target.id)).toBe(allowed);
      const parents = await retrievalRepository.findDocumentChunks([target.id], scopeForUser);
      expect(parents.length > 0).toBe(allowed);
    });
  }

  for (const role of ROLES) {
    it(`${role.key} sees exactly the expected set (vector/BM25/hybrid)`, async () => {
      const roleAccess = access.get(role.key)!;
      const scopeForUser = acl.toRetrievalScope(roleAccess);
      const expectedIds = new Set(
        [...documents.values()]
          .filter((document) => expectsAllowed(role, document))
          .map((document) => document.id),
      );

      const vector = await retrieval.search('年假', KB_ID, 50, scopeForUser);
      expect(new Set(vector.map((row) => row.documentId))).toEqual(expectedIds);

      const keyword = await retrieval.searchKeyword('年假', KB_ID, 50, scopeForUser, 0);
      expect(new Set(keyword.map((row) => row.documentId))).toEqual(expectedIds);

      const hybrid = await retrieval.hybridSearch('年假', KB_ID, 50, scopeForUser, {
        keywordMinScore: 0,
      });
      expect(new Set(hybrid.map((row) => row.documentId))).toEqual(expectedIds);
    });
  }
});
