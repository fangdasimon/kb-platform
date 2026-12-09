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
  let documentId: string | undefined;
  let storageKey: string | undefined;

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
  });

  afterAll(async () => {
    if (documentId) {
      await prisma.document.delete({ where: { id: documentId } }).catch(() => undefined);
    }
    if (storageKey) {
      await storage.delete(storageKey).catch(() => undefined);
    }
    if (kbId) {
      await prisma.knowledgeBase.delete({ where: { id: kbId } }).catch(() => undefined);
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

    const upload = await uploadService.upload({
      kbId,
      title: 'T-021 sample',
      fileName: 'sample.pdf',
      fileType: 'pdf',
      buffer,
      classification: 1,
      aclGroupIds: [],
    });
    documentId = upload.documentId;

    const pending = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
    storageKey = pending.sourceUri;
    expect(pending.status).toBe('pending');
    expect(pending.progress).toBe(0);
    expect(pending.contentMd5).toMatch(/^[0-9a-f]{32}$/);

    await processor.process({ documentId, taskId: upload.taskId, attempt: 1 });

    const completed = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
    expect(completed.status).toBe('completed');
    expect(completed.progress).toBe(100);
    expect(completed.pageCount).toBe(1);

    const chunks = await prisma.chunk.findMany({ where: { docId: documentId } });
    const children = chunks.filter((chunk) => chunk.parentId !== null);
    expect(chunks.length).toBeGreaterThan(0);
    expect(children.length).toBeGreaterThan(0);

    const embeddings = await prisma.embedding.findMany({
      where: { chunkId: { in: children.map((chunk) => chunk.id) } },
    });
    expect(embeddings).toHaveLength(children.length);

    await expect(
      uploadService.upload({
        kbId,
        title: 'duplicate',
        fileName: 'sample.pdf',
        fileType: 'pdf',
        buffer,
        classification: 1,
        aclGroupIds: [],
      }),
    ).rejects.toMatchObject({ code: 'DUPLICATE', documentId });
  });
});
