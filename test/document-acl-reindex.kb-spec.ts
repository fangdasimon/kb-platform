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
import { AclReindexModule } from '../src/modules/admin/acl-reindex.module';
import { DocumentAclReindexService } from '../src/modules/admin/document-acl-reindex.service';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import {
  RETRIEVAL_REPOSITORY,
  type RetrievalRepository,
} from '../src/modules/retrieval/retrieval.repository';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

const SOURCE = 'acl-reindex-test';
const KB_ID = '00000000-0000-4000-8000-00000000db01';
const ROOT_DEPT = '00000000-0000-4000-8000-00000000db10';
const HR_DEPT = '00000000-0000-4000-8000-00000000db11';
const RD_DEPT = '00000000-0000-4000-8000-00000000db12';
const HR_USER = '00000000-0000-4000-8000-00000000db21';
const RD_USER = '00000000-0000-4000-8000-00000000db22';
const HR_SUBTREE = '00000000-0000-4000-8000-00000000db31';
const RD_SUBTREE = '00000000-0000-4000-8000-00000000db32';
const HR_DOC = '00000000-0000-4000-8000-00000000db41';
const RD_DOC = '00000000-0000-4000-8000-00000000db42';
const EMPTY_KB = '00000000-0000-4000-8000-00000000db51';

function fixedEmbedding(): number[] {
  const vector = new Array<number>(1024).fill(0);
  vector[0] = 1;
  return vector;
}

describe('Document ACL reindex', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let acl: AclService;
  let retrieval: RetrievalService;
  let retrievalRepository: RetrievalRepository;
  let reindex: DocumentAclReindexService;
  let metrics: MetricsService;

  async function cleanup(): Promise<void> {
    await prisma.document.deleteMany({ where: { kbId: { in: [KB_ID, EMPTY_KB] } } });
    await prisma.knowledgeBase.deleteMany({ where: { id: { in: [KB_ID, EMPTY_KB] } } });
    await prisma.aclGroupMember.deleteMany({
      where: { subjectId: { in: [HR_USER, RD_USER] } },
    });
    await prisma.aclGroup.deleteMany({ where: { id: { in: [HR_SUBTREE, RD_SUBTREE] } } });
    await prisma.employeeDepartment.deleteMany({
      where: { employeeId: { in: [HR_USER, RD_USER] } },
    });
    await prisma.employee.deleteMany({ where: { id: { in: [HR_USER, RD_USER] } } });
    for (const id of [HR_DEPT, RD_DEPT]) {
      await prisma.department.updateMany({ where: { id }, data: { parentId: null } });
    }
    await prisma.department.deleteMany({ where: { id: { in: [HR_DEPT, RD_DEPT] } } });
    await prisma.department.deleteMany({ where: { id: ROOT_DEPT } });
  }

  async function seedDocument(documentId: string, title: string, groups: string[]): Promise<void> {
    await prisma.document.create({
      data: {
        id: documentId,
        kbId: KB_ID,
        title,
        sourceUri: `acl-reindex-test/${documentId}`,
        classification: 1,
        aclGroupIds: groups,
        status: 'completed',
      },
    });
    const parentId = randomUUID();
    const childId = randomUUID();
    await prisma.chunk.createMany({
      data: [
        {
          id: parentId,
          docId: documentId,
          kbId: KB_ID,
          parentId: null,
          chunkIndex: 0,
          content: `# ${title}`,
          aclGroupIds: groups,
          classification: 1,
        },
        {
          id: childId,
          docId: documentId,
          kbId: KB_ID,
          parentId,
          chunkIndex: 1,
          content: `${title}：年假规定`,
          aclGroupIds: groups,
          classification: 1,
        },
      ],
    });
    await retrieval.indexChunk({
      chunkId: childId,
      kbId: KB_ID,
      content: `${title}：年假规定`,
      aclGroupIds: groups,
      classification: 1,
    });
  }

  /** Document ahead of the index copies: the state a failed ACL sync leaves. */
  async function driftCopies(documentId: string, documentGroups: string[], copyGroups: string[]) {
    await prisma.document.update({
      where: { id: documentId },
      data: { aclGroupIds: documentGroups },
    });
    const chunks = await prisma.chunk.findMany({ where: { docId: documentId } });
    await prisma.chunk.updateMany({
      where: { docId: documentId },
      data: { aclGroupIds: copyGroups },
    });
    await prisma.embedding.updateMany({
      where: { chunkId: { in: chunks.map((chunk) => chunk.id) } },
      data: { aclGroupIds: copyGroups },
    });
  }

  async function scopeOf(unionId: string) {
    const access = await acl.getUserAccessByUnionId(unionId);
    if (!access) {
      throw new Error(`missing test employee ${unionId}`);
    }
    return acl.toRetrievalScope(access);
  }

  async function visibleDocuments(unionId: string): Promise<Set<string>> {
    const rows = await retrieval.search('年假', KB_ID, 10, await scopeOf(unionId));
    return new Set(rows.map((row) => row.documentId));
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule,
        PrismaModule,
        EmbeddingModule,
        RetrievalModule,
        AclModule,
        AclReindexModule,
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
    reindex = moduleRef.get(DocumentAclReindexService);
    metrics = moduleRef.get(MetricsService);

    await cleanup();

    await prisma.department.createMany({
      data: [
        {
          id: ROOT_DEPT,
          parentId: null,
          path: '/acl-reindex-root',
          name: 'Root',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_DEPT,
          parentId: ROOT_DEPT,
          path: '/acl-reindex-root/hr',
          name: '人力资源部',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD_DEPT,
          parentId: ROOT_DEPT,
          path: '/acl-reindex-root/rd',
          name: '研发部',
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employee.createMany({
      data: [
        { id: HR_USER, unionId: 'acl-reindex-hr', name: 'HR 员工', employeeNo: 'ARX-001' },
        { id: RD_USER, unionId: 'acl-reindex-rd', name: '研发员工', employeeNo: 'ARX-002' },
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
    await prisma.knowledgeBase.create({
      data: {
        id: KB_ID,
        name: 'ACL 重索引测试库',
        ownerDeptId: HR_DEPT,
        defaultPermission: 'read',
        classification: 2,
        createdBy: HR_USER,
      },
    });
    await seedDocument(HR_DOC, 'HR 休假制度', [HR_SUBTREE]);
    await seedDocument(RD_DOC, '研发值班制度', [RD_SUBTREE]);

    await prisma.knowledgeBase.create({
      data: {
        id: EMPTY_KB,
        name: 'ACL 重索引空库',
        ownerDeptId: HR_DEPT,
        defaultPermission: 'read',
        classification: 2,
        createdBy: HR_USER,
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('repairs chunks and embeddings that drifted behind the document', async () => {
    await driftCopies(RD_DOC, [HR_SUBTREE], [RD_SUBTREE]);
    expect(await visibleDocuments('acl-reindex-hr')).toEqual(new Set([HR_DOC]));
    expect(await visibleDocuments('acl-reindex-rd')).toEqual(new Set([RD_DOC]));

    const startedAt = Date.now();
    const result = await reindex.reindexDocument(RD_DOC);
    const elapsedMs = Date.now() - startedAt;

    expect(result).toMatchObject({ documents: 1, chunks: 2, embeddings: 1 });
    expect(elapsedMs).toBeLessThan(5 * 60 * 1000);

    const chunks = await prisma.chunk.findMany({ where: { docId: RD_DOC } });
    expect(chunks.every((chunk) => chunk.aclGroupIds.join() === HR_SUBTREE)).toBe(true);
    const embeddings = await prisma.embedding.findMany({
      where: { chunkId: { in: chunks.map((chunk) => chunk.id) } },
    });
    expect(embeddings.every((embedding) => embedding.aclGroupIds.join() === HR_SUBTREE)).toBe(true);

    expect(await visibleDocuments('acl-reindex-hr')).toEqual(new Set([HR_DOC, RD_DOC]));
    expect(await visibleDocuments('acl-reindex-rd')).toEqual(new Set());
    expect(
      await retrievalRepository.findDocumentChunks([RD_DOC], await scopeOf('acl-reindex-hr')),
    ).toHaveLength(2);
    expect(
      await retrievalRepository.findDocumentChunks([RD_DOC], await scopeOf('acl-reindex-rd')),
    ).toHaveLength(0);
    expect(await metrics.render()).toContain('kb_acl_reindex_total');
  });

  it('reindexes a whole knowledge base and is idempotent', async () => {
    await driftCopies(RD_DOC, [RD_SUBTREE], [HR_SUBTREE]);
    await driftCopies(HR_DOC, [RD_SUBTREE], [HR_SUBTREE]);

    const first = await reindex.reindexKnowledgeBase(KB_ID);
    expect(first).toMatchObject({ documents: 2, chunks: 4, embeddings: 2 });

    const second = await reindex.reindexKnowledgeBase(KB_ID);
    expect(second).toEqual(first);

    expect(await visibleDocuments('acl-reindex-hr')).toEqual(new Set());
    expect(await visibleDocuments('acl-reindex-rd')).toEqual(new Set([HR_DOC, RD_DOC]));
  });

  it('rejects unknown documents without touching anything', async () => {
    await expect(
      reindex.reindexDocument('00000000-0000-4000-8000-00000000db99'),
    ).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
  });

  it('rejects unknown knowledge bases', async () => {
    await expect(
      reindex.reindexKnowledgeBase('00000000-0000-4000-8000-00000000db98'),
    ).rejects.toMatchObject({ code: 'KB_NOT_FOUND' });
  });

  it('returns zero counts for an empty knowledge base', async () => {
    await expect(reindex.reindexKnowledgeBase(EMPTY_KB)).resolves.toMatchObject({
      kbId: EMPTY_KB,
      documents: 0,
      chunks: 0,
      embeddings: 0,
    });
  });
});
