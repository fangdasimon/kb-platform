import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import { EMBEDDING_PROVIDER } from '../src/infrastructure/model/embedding-provider.port';
import { DocreaderModule } from '../src/infrastructure/parser/docreader.module';
import { IngestQueueService } from '../src/infrastructure/queue/ingest-queue.service';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../src/infrastructure/storage/object-storage.port';
import { StorageModule } from '../src/infrastructure/storage/storage.module';
import type { UserAccess } from '../src/modules/acl/acl.types';
import { DocumentIngestProcessor } from '../src/modules/ingest/document-ingest.processor';
import { DocumentUploadService } from '../src/modules/ingest/document-upload.service';
import { IngestModule } from '../src/modules/ingest/ingest.module';

const DIMENSION = 1024;

describe('Upload pipeline', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let uploadService: DocumentUploadService;
  let processor: DocumentIngestProcessor;
  let storage: ObjectStorage;
  let departmentId: string;
  let employeeId: string;
  let kbId: string;
  let otherKbId: string;
  let adminGroupId: string;
  let actor: UserAccess;
  let documentId: string | undefined;
  const extraDocumentIds: string[] = [];
  const storageKeys: string[] = [];

  beforeAll(async () => {
    const embedBatch = vi
      .fn<(texts: string[]) => Promise<number[][]>>()
      .mockImplementation((texts) =>
        Promise.resolve(texts.map(() => Array.from({ length: DIMENSION }, () => 0.1))),
      );

    moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule,
        PrismaModule,
        StorageModule,
        DocreaderModule,
        EmbeddingModule,
        IngestModule,
      ],
    })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({
        embed: async (text: string) => (await embedBatch([text]))[0] ?? [],
        embedBatch: (texts: string[]) => embedBatch(texts),
      })
      .overrideProvider(IngestQueueService)
      .useValue({ enqueueDocument: vi.fn().mockResolvedValue({ taskId: 'task-1' }) })
      .compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    uploadService = moduleRef.get(DocumentUploadService);
    processor = moduleRef.get(DocumentIngestProcessor);
    storage = moduleRef.get<ObjectStorage>(OBJECT_STORAGE);

    departmentId = randomUUID();
    employeeId = randomUUID();
    kbId = randomUUID();
    otherKbId = randomUUID();

    await prisma.department.create({
      data: {
        id: departmentId,
        parentId: null,
        path: `/test/${departmentId}`,
        name: 'T-021 Department',
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.employee.create({
      data: {
        id: employeeId,
        unionId: `union-${employeeId}`,
        name: 'T-021 User',
        status: 'active',
        employeeNo: `no-${employeeId}`,
        email: null,
        title: null,
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.knowledgeBase.create({
      data: {
        id: kbId,
        name: `T-021 KB ${kbId}`,
        ownerDeptId: departmentId,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employeeId,
      },
    });
    await prisma.knowledgeBase.create({
      data: {
        id: otherKbId,
        name: `T-021 Other KB ${otherKbId}`,
        ownerDeptId: departmentId,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employeeId,
      },
    });

    await prisma.aclGroup.create({
      data: {
        type: 'dept_subtree',
        refId: departmentId,
        name: `T-021 subtree ${departmentId}`,
        classification: 1,
      },
    });
    let adminGroup = await prisma.aclGroup.findFirst({
      where: { type: 'group', refId: null, name: '平台管理员' },
    });
    if (!adminGroup) {
      adminGroup = await prisma.aclGroup.create({
        data: { type: 'group', refId: null, name: '平台管理员', classification: 1 },
      });
    }
    adminGroupId = adminGroup.id;
    await prisma.aclGroupMember.create({
      data: { groupId: adminGroup.id, subjectType: 'employee', subjectId: employeeId },
    });
    actor = {
      employeeId,
      unionId: `union-${employeeId}`,
      name: 'T-021 User',
      status: 'active',
      departments: [{ id: departmentId, path: `/test/${departmentId}`, name: 'T-021 Department' }],
      directDepartments: [
        { id: departmentId, path: `/test/${departmentId}`, name: 'T-021 Department' },
      ],
      groups: [{ id: adminGroup.id, type: 'group', name: '平台管理员', classification: 1 }],
      clearance: 1,
    };
  });

  afterAll(async () => {
    for (const id of [documentId, ...extraDocumentIds]) {
      if (id) {
        await prisma.document.delete({ where: { id } }).catch(() => undefined);
      }
    }
    for (const key of storageKeys) {
      await storage.delete(key).catch(() => undefined);
    }
    for (const id of [kbId, otherKbId]) {
      if (id) {
        await prisma.knowledgeBase.delete({ where: { id } }).catch(() => undefined);
      }
    }
    if (adminGroupId && employeeId) {
      await prisma.aclGroupMember
        .deleteMany({ where: { groupId: adminGroupId, subjectId: employeeId } })
        .catch(() => undefined);
    }
    if (departmentId) {
      await prisma.aclGroup
        .deleteMany({ where: { type: 'dept_subtree', refId: departmentId } })
        .catch(() => undefined);
    }
    if (employeeId) {
      await prisma.employee.delete({ where: { id: employeeId } }).catch(() => undefined);
    }
    if (departmentId) {
      await prisma.department.delete({ where: { id: departmentId } }).catch(() => undefined);
    }
    await moduleRef.close();
  });

  it('uploads a pending document, processes it, and indexes children', async () => {
    const buffer = await readFile(join(process.cwd(), 'test/fixtures/sample.pdf'));

    const upload = await uploadService.upload(
      {
        kbId,
        title: 'T-021 sample',
        fileName: 'sample.pdf',
        fileType: 'pdf',
        buffer,
        classification: 1,
        aclGroupIds: [],
      },
      actor,
    );
    documentId = upload.documentId;

    const pending = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
    storageKeys.push(pending.sourceUri);
    expect(pending.status).toBe('pending');
    expect(pending.progress).toBe(0);
    expect(pending.contentMd5).toMatch(/^[0-9a-f]{32}$/);

    await processor.process({ documentId, taskId: upload.taskId, attempt: 1 });

    const completed = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
    expect(completed.status).toBe('completed');
    expect(completed.progress).toBe(100);
    expect(completed.pageCount).toBe(1);

    const chunks = await prisma.chunk.findMany({ where: { docId: documentId } });
    const parents = chunks.filter((chunk) => chunk.parentId === null);
    const children = chunks.filter((chunk) => chunk.parentId !== null);
    expect(chunks.length).toBeGreaterThan(0);
    expect(children.length).toBeGreaterThan(0);
    for (const child of children) {
      const parent = parents.find((candidate) => candidate.id === child.parentId);
      expect(parent?.parentId).toBeNull();
      expect(parent?.content).toContain(child.content);
    }

    const embeddings = await prisma.embedding.findMany({
      where: { chunkId: { in: children.map((chunk) => chunk.id) } },
    });
    expect(embeddings).toHaveLength(children.length);

    await expect(
      uploadService.upload(
        {
          kbId,
          title: 'duplicate',
          fileName: 'sample.pdf',
          fileType: 'pdf',
          buffer,
          classification: 1,
          aclGroupIds: [],
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: 'DUPLICATE', documentId });

    const otherKbUpload = await uploadService.upload(
      {
        kbId: otherKbId,
        title: 'T-021 same bytes other KB',
        fileName: 'sample.pdf',
        fileType: 'pdf',
        buffer,
        classification: 1,
        aclGroupIds: [],
      },
      actor,
    );
    extraDocumentIds.push(otherKbUpload.documentId);
    const otherPending = await prisma.document.findUniqueOrThrow({
      where: { id: otherKbUpload.documentId },
    });
    storageKeys.push(otherPending.sourceUri);
    expect(otherPending.status).toBe('pending');

    const longMarkdown = [
      '# 长文档',
      ...Array.from(
        { length: 40 },
        (_, index) => `## 第 ${index} 节\n\n第${index}条：员工每年享有带薪年假，需提前申请。`,
      ),
    ].join('\n\n');
    const longUpload = await uploadService.upload(
      {
        kbId: otherKbId,
        title: 'T-021 long document',
        fileName: 'long.md',
        fileType: 'md',
        buffer: Buffer.from(longMarkdown),
        classification: 1,
        aclGroupIds: [],
      },
      actor,
    );
    extraDocumentIds.push(longUpload.documentId);
    const longPending = await prisma.document.findUniqueOrThrow({
      where: { id: longUpload.documentId },
    });
    storageKeys.push(longPending.sourceUri);

    await processor.process({
      documentId: longUpload.documentId,
      taskId: longUpload.taskId,
      attempt: 1,
    });
    const longChunks = await prisma.chunk.findMany({ where: { docId: longUpload.documentId } });
    const longParents = longChunks.filter((chunk) => chunk.parentId === null);
    expect(longParents.length).toBeGreaterThan(1);
    for (const child of longChunks.filter((chunk) => chunk.parentId !== null)) {
      const parent = longParents.find((candidate) => candidate.id === child.parentId);
      expect(parent?.parentId).toBeNull();
      expect(parent?.content).toContain(child.content);
    }
  });
});
