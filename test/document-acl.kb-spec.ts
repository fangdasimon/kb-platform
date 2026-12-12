import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MetricsModule } from '../src/common/metrics/metrics.module';
import { MetricsService } from '../src/common/metrics/metrics.service';
import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import { EMBEDDING_PROVIDER } from '../src/infrastructure/model/embedding-provider.port';
import { AclModule } from '../src/modules/acl/acl.module';
import { AclService } from '../src/modules/acl/acl.service';
import { AdminModule } from '../src/modules/admin/admin.module';
import { DocumentAclService } from '../src/modules/admin/document-acl.service';
import { AuditModule } from '../src/modules/audit/audit.module';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import {
  RETRIEVAL_REPOSITORY,
  type RetrievalRepository,
} from '../src/modules/retrieval/retrieval.repository';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

const SOURCE = 'document-acl-test';
const KB_ID = '00000000-0000-4000-8000-00000000da01';
const ROOT_DEPT = '00000000-0000-4000-8000-00000000da10';
const HR_DEPT = '00000000-0000-4000-8000-00000000da11';
const RD_DEPT = '00000000-0000-4000-8000-00000000da12';
const PLATFORM = '00000000-0000-4000-8000-00000000da21';
const HR_ADMIN = '00000000-0000-4000-8000-00000000da22';
const RD_ADMIN = '00000000-0000-4000-8000-00000000da23';
const HR_USER = '00000000-0000-4000-8000-00000000da24';
const RD_USER = '00000000-0000-4000-8000-00000000da25';
const PLATFORM_GROUP_FALLBACK = '00000000-0000-4000-8000-00000000da31';
const KB_ADMIN_GROUP_FALLBACK = '00000000-0000-4000-8000-00000000da32';
const HR_SUBTREE = '00000000-0000-4000-8000-00000000da33';
const RD_SUBTREE = '00000000-0000-4000-8000-00000000da34';
const HR_DOC = '00000000-0000-4000-8000-00000000da41';
const RD_DOC = '00000000-0000-4000-8000-00000000da42';

function fixedEmbedding(): number[] {
  const vector = new Array<number>(1024).fill(0);
  vector[0] = 1;
  return vector;
}

describe('Document-level ACL admin API', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let acl: AclService;
  let retrieval: RetrievalService;
  let retrievalRepository: RetrievalRepository;
  let documentAcl: DocumentAclService;
  let metrics: MetricsService;
  let platform: Awaited<ReturnType<AclService['getUserAccessByUnionId']>>;
  let platformGroupId: string;
  let kbAdminGroupId: string;
  let createdPlatformGroup = false;
  let createdKbAdminGroup = false;

  async function cleanup(): Promise<void> {
    await prisma.document.deleteMany({ where: { kbId: KB_ID } });
    await prisma.knowledgeBase.deleteMany({ where: { id: KB_ID } });
    await prisma.auditLog.deleteMany({
      where: { actorId: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER, RD_USER] } },
    });
    await prisma.aclGroupMember.deleteMany({
      where: { subjectId: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER, RD_USER] } },
    });
    const removableGroups = [HR_SUBTREE, RD_SUBTREE];
    if (createdPlatformGroup) {
      removableGroups.push(platformGroupId);
    }
    if (createdKbAdminGroup) {
      removableGroups.push(kbAdminGroupId);
    }
    await prisma.aclGroup.deleteMany({ where: { id: { in: removableGroups } } });
    await prisma.employeeDepartment.deleteMany({
      where: { employeeId: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER, RD_USER] } },
    });
    await prisma.employee.deleteMany({
      where: { id: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER, RD_USER] } },
    });
    for (const id of [HR_DEPT, RD_DEPT]) {
      await prisma.department.updateMany({ where: { id }, data: { parentId: null } });
    }
    await prisma.department.deleteMany({ where: { id: { in: [HR_DEPT, RD_DEPT] } } });
    await prisma.department.deleteMany({ where: { id: ROOT_DEPT } });
  }

  async function accessOf(unionId: string) {
    const access = await acl.getUserAccessByUnionId(unionId);
    if (!access) {
      throw new Error(`missing test employee ${unionId}`);
    }
    return access;
  }

  async function visibleDocuments(unionId: string): Promise<Set<string>> {
    const access = await accessOf(unionId);
    const rows = await retrieval.search('年假', KB_ID, 10, acl.toRetrievalScope(access));
    return new Set(rows.map((row) => row.documentId));
  }

  async function indexDocument(documentId: string, title: string, groups: string[]): Promise<void> {
    await prisma.document.create({
      data: {
        id: documentId,
        kbId: KB_ID,
        title,
        sourceUri: `document-acl-test/${documentId}`,
        classification: 1,
        aclGroupIds: groups,
        status: 'completed',
      },
    });
    const chunkId = randomUUID();
    await prisma.chunk.create({
      data: {
        id: chunkId,
        docId: documentId,
        kbId: KB_ID,
        chunkIndex: 0,
        content: `年假规定：${title}`,
        aclGroupIds: groups,
        classification: 1,
      },
    });
    await retrieval.indexChunk({
      chunkId,
      kbId: KB_ID,
      content: `年假规定：${title}`,
      aclGroupIds: groups,
      classification: 1,
    });
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule,
        PrismaModule,
        EmbeddingModule,
        RetrievalModule,
        AclModule,
        AdminModule,
        AuditModule,
        MetricsModule,
      ],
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
    documentAcl = moduleRef.get(DocumentAclService);
    metrics = moduleRef.get(MetricsService);

    await cleanup();

    await prisma.department.createMany({
      data: [
        {
          id: ROOT_DEPT,
          parentId: null,
          path: '/document-acl-root',
          name: 'Root',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_DEPT,
          parentId: ROOT_DEPT,
          path: '/document-acl-root/hr',
          name: '人力资源部',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD_DEPT,
          parentId: ROOT_DEPT,
          path: '/document-acl-root/rd',
          name: '研发部',
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });

    await prisma.employee.createMany({
      data: [
        { id: PLATFORM, unionId: 'doc-acl-platform', name: '平台管理员', employeeNo: 'DACL-001' },
        { id: HR_ADMIN, unionId: 'doc-acl-hr-admin', name: 'HR 管理员', employeeNo: 'DACL-002' },
        { id: RD_ADMIN, unionId: 'doc-acl-rd-admin', name: '研发管理员', employeeNo: 'DACL-003' },
        { id: HR_USER, unionId: 'doc-acl-hr-user', name: 'HR 员工', employeeNo: 'DACL-004' },
        { id: RD_USER, unionId: 'doc-acl-rd-user', name: '研发员工', employeeNo: 'DACL-005' },
      ].map((employee) => ({
        ...employee,
        status: 'active',
        email: null,
        title: null,
        source: SOURCE,
        syncedAt: new Date(),
      })),
    });
    await prisma.employeeDepartment.createMany({
      data: [
        { employeeId: HR_ADMIN, deptId: HR_DEPT, isPrimary: true },
        { employeeId: RD_ADMIN, deptId: RD_DEPT, isPrimary: true },
        { employeeId: HR_USER, deptId: HR_DEPT, isPrimary: true },
        { employeeId: RD_USER, deptId: RD_DEPT, isPrimary: true },
      ],
    });
    await prisma.aclGroup.createMany({
      data: [
        {
          id: HR_SUBTREE,
          type: 'dept_subtree',
          refId: HR_DEPT,
          name: '人力资源部（含子部门）',
          classification: 1,
        },
        {
          id: RD_SUBTREE,
          type: 'dept_subtree',
          refId: RD_DEPT,
          name: '研发部（含子部门）',
          classification: 1,
        },
      ],
    });

    const ensureAdminGroup = async (
      name: string,
      fallbackId: string,
    ): Promise<{ id: string; created: boolean }> => {
      const existing = await prisma.aclGroup.findFirst({
        where: { type: 'group', refId: null, name },
        select: { id: true },
      });
      if (existing) {
        return { id: existing.id, created: false };
      }
      await prisma.aclGroup.create({
        data: { id: fallbackId, type: 'group', refId: null, name, classification: 2 },
      });
      return { id: fallbackId, created: true };
    };
    const platformGroup = await ensureAdminGroup('平台管理员', PLATFORM_GROUP_FALLBACK);
    const kbAdminGroup = await ensureAdminGroup('知识管理员', KB_ADMIN_GROUP_FALLBACK);
    platformGroupId = platformGroup.id;
    kbAdminGroupId = kbAdminGroup.id;
    createdPlatformGroup = platformGroup.created;
    createdKbAdminGroup = kbAdminGroup.created;

    await prisma.aclGroupMember.createMany({
      data: [
        { groupId: platformGroupId, subjectType: 'employee', subjectId: PLATFORM },
        { groupId: kbAdminGroupId, subjectType: 'employee', subjectId: HR_ADMIN },
        { groupId: kbAdminGroupId, subjectType: 'employee', subjectId: RD_ADMIN },
      ],
    });
    await prisma.knowledgeBase.create({
      data: {
        id: KB_ID,
        name: '文档 ACL 测试库',
        ownerDeptId: HR_DEPT,
        defaultPermission: 'read',
        classification: 2,
        createdBy: HR_ADMIN,
      },
    });

    await indexDocument(HR_DOC, 'HR 休假制度', [HR_SUBTREE]);
    await indexDocument(RD_DOC, '研发值班制度', [RD_SUBTREE]);

    platform = await accessOf('doc-acl-platform');
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('lets a platform admin override one document and retrieval follows immediately', async () => {
    expect(await visibleDocuments('doc-acl-hr-user')).toEqual(new Set([HR_DOC]));
    expect(await visibleDocuments('doc-acl-rd-user')).toEqual(new Set([RD_DOC]));

    const updated = await documentAcl.updateAcl(platform!, RD_DOC, [HR_SUBTREE]);

    expect(updated).toMatchObject({
      documentId: RD_DOC,
      kbId: KB_ID,
      classification: 1,
      aclGroupIds: [HR_SUBTREE],
    });

    const row = await prisma.document.findUniqueOrThrow({ where: { id: RD_DOC } });
    expect(row.aclGroupIds).toEqual([HR_SUBTREE]);

    // The denormalised copies used by retrieval must move with the document.
    const chunks = await prisma.chunk.findMany({ where: { docId: RD_DOC } });
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((chunk) => chunk.aclGroupIds.join() === HR_SUBTREE)).toBe(true);
    const embeddings = await prisma.embedding.findMany({
      where: { chunkId: { in: chunks.map((chunk) => chunk.id) } },
    });
    expect(embeddings.length).toBeGreaterThan(0);
    expect(embeddings.every((embedding) => embedding.aclGroupIds.join() === HR_SUBTREE)).toBe(true);

    expect(await visibleDocuments('doc-acl-hr-user')).toEqual(new Set([HR_DOC, RD_DOC]));
    expect(await visibleDocuments('doc-acl-rd-user')).toEqual(new Set());

    const hrScope = acl.toRetrievalScope(await accessOf('doc-acl-hr-user'));
    const rdScope = acl.toRetrievalScope(await accessOf('doc-acl-rd-user'));
    const hrKeyword = await retrieval.searchKeyword('年假', KB_ID, 10, hrScope, 0);
    expect(new Set(hrKeyword.map((row) => row.documentId))).toEqual(new Set([HR_DOC, RD_DOC]));
    const rdKeyword = await retrieval.searchKeyword('年假', KB_ID, 10, rdScope, 0);
    expect(rdKeyword).toEqual([]);
    const hrHybrid = await retrieval.hybridSearch('年假', KB_ID, 10, hrScope, {
      keywordMinScore: 0,
    });
    expect(new Set(hrHybrid.map((row) => row.documentId))).toEqual(new Set([HR_DOC, RD_DOC]));
    expect(await retrievalRepository.findDocumentChunks([RD_DOC], hrScope)).not.toEqual([]);
    expect(await retrievalRepository.findDocumentChunks([RD_DOC], rdScope)).toEqual([]);

    const audit = await prisma.auditLog.findFirst({
      where: { actorId: PLATFORM, action: 'document.acl.update', resourceId: RD_DOC },
    });
    expect(audit?.result).toBe('allowed');

    expect(await metrics.render()).toContain('kb_acl_changes_total');
  });

  it('lets a knowledge admin of the owning department update a document ACL', async () => {
    const hrAdmin = await accessOf('doc-acl-hr-admin');
    const updated = await documentAcl.updateAcl(hrAdmin, RD_DOC, [
      HR_SUBTREE.toUpperCase(),
      RD_SUBTREE,
    ]);
    expect(updated.aclGroupIds).toEqual([HR_SUBTREE, RD_SUBTREE]);
  });

  it('denies a knowledge admin of another department, with an audit trail', async () => {
    const rdAdmin = await accessOf('doc-acl-rd-admin');
    await expect(documentAcl.updateAcl(rdAdmin, HR_DOC, [RD_SUBTREE])).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const audit = await prisma.auditLog.findFirst({
      where: { actorId: RD_ADMIN, action: 'document.acl.update', resourceId: HR_DOC },
    });
    expect(audit).toMatchObject({ result: 'denied', reason: 'FORBIDDEN' });
    const unchanged = await prisma.document.findUniqueOrThrow({ where: { id: HR_DOC } });
    expect(unchanged.aclGroupIds).toEqual([HR_SUBTREE]);
  });

  it('denies a regular employee, with an audit trail', async () => {
    const hrUser = await accessOf('doc-acl-hr-user');
    await expect(documentAcl.updateAcl(hrUser, RD_DOC, [HR_SUBTREE])).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const audit = await prisma.auditLog.findFirst({
      where: { actorId: HR_USER, action: 'document.acl.update', resourceId: RD_DOC },
    });
    expect(audit).toMatchObject({ result: 'denied', reason: 'FORBIDDEN' });
  });

  it('enforces the same scope on reads and hides unknown documents', async () => {
    const hrAdmin = await accessOf('doc-acl-hr-admin');
    const hrUser = await accessOf('doc-acl-hr-user');
    await documentAcl.updateAcl(hrAdmin, RD_DOC, [HR_SUBTREE, RD_SUBTREE]);

    await expect(documentAcl.getAcl(hrAdmin, RD_DOC)).resolves.toMatchObject({
      documentId: RD_DOC,
      aclGroupIds: [HR_SUBTREE, RD_SUBTREE],
    });
    await expect(documentAcl.getAcl(hrUser, RD_DOC)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      documentAcl.getAcl(hrAdmin, '00000000-0000-4000-8000-00000000da99'),
    ).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
  });

  it('rejects empty, malformed and unknown ACL groups without changing the document', async () => {
    const hrAdmin = await accessOf('doc-acl-hr-admin');
    await documentAcl.updateAcl(hrAdmin, RD_DOC, [HR_SUBTREE, RD_SUBTREE]);

    await expect(documentAcl.updateAcl(platform!, RD_DOC, [])).rejects.toMatchObject({
      code: 'ACL_EMPTY',
    });
    await expect(documentAcl.updateAcl(platform!, RD_DOC, ['not-a-uuid'])).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(
      documentAcl.updateAcl(platform!, RD_DOC, ['00000000-0000-4000-8000-00000000da98']),
    ).rejects.toMatchObject({ code: 'GROUP_NOT_FOUND' });

    const row = await prisma.document.findUniqueOrThrow({ where: { id: RD_DOC } });
    expect(row.aclGroupIds).toEqual([HR_SUBTREE, RD_SUBTREE]);
  });
});
