import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { DocreaderModule } from '../src/infrastructure/parser/docreader.module';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../src/infrastructure/storage/object-storage.port';
import { StorageModule } from '../src/infrastructure/storage/storage.module';
import { chunkMarkdownParentChild } from '../src/modules/ingest/chunker/parent-child-chunker';
import { DocumentValidationError } from '../src/modules/ingest/document-validation';
import { IngestModule } from '../src/modules/ingest/ingest.module';
import {
  INGEST_REPOSITORY,
  type IngestRepository,
  type NewChunkRow,
} from '../src/modules/ingest/ingest.repository';
import { IngestService } from '../src/modules/ingest/ingest.service';

describe('Minimal ingest', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let storage: ObjectStorage;
  let service: IngestService;
  let departmentId: string;
  let employeeId: string;
  let kbId: string;
  let otherKbId: string;
  let documentId: string | undefined;
  let multiParentDocumentId: string | undefined;
  let otherDocumentId: string | undefined;
  let storageKey: string | undefined;
  let otherStorageKey: string | undefined;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, StorageModule, DocreaderModule, IngestModule],
    }).compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    storage = moduleRef.get<ObjectStorage>(OBJECT_STORAGE);
    service = moduleRef.get(IngestService);

    departmentId = randomUUID();
    employeeId = randomUUID();
    kbId = randomUUID();
    otherKbId = randomUUID();

    await prisma.department.create({
      data: {
        id: departmentId,
        parentId: null,
        path: `/test/${departmentId}`,
        name: 'T-008 Department',
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.employee.create({
      data: {
        id: employeeId,
        unionId: `union-${employeeId}`,
        name: 'T-008 User',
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
        name: `T-008 KB ${kbId}`,
        ownerDeptId: departmentId,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employeeId,
      },
    });
    await prisma.knowledgeBase.create({
      data: {
        id: otherKbId,
        name: `T-008 Other KB ${otherKbId}`,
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
    if (multiParentDocumentId) {
      await prisma.document.delete({ where: { id: multiParentDocumentId } }).catch(() => undefined);
    }
    if (otherDocumentId) {
      await prisma.document.delete({ where: { id: otherDocumentId } }).catch(() => undefined);
    }
    if (otherStorageKey) {
      await storage.delete(otherStorageKey).catch(() => undefined);
    }
    if (otherKbId) {
      await prisma.knowledgeBase.delete({ where: { id: otherKbId } }).catch(() => undefined);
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

  it('persists one document with chunks and marks it completed', async () => {
    const buffer = await readFile(join(process.cwd(), 'test/fixtures/sample.pdf'));

    const result = await service.ingest({
      kbId,
      title: 'T-008 sample',
      fileName: 'sample.pdf',
      fileType: 'pdf',
      buffer,
      classification: 1,
      aclGroupIds: [],
    });
    documentId = result.documentId;
    storageKey = result.storageKey;

    expect(result.chunkCount).toBeGreaterThan(0);

    const document = await prisma.document.findUnique({ where: { id: result.documentId } });
    expect(document?.status).toBe('completed');
    expect(document?.progress).toBe(100);
    expect(document?.sourceUri).toBe(result.storageKey);
    expect(document?.contentMd5).toMatch(/^[0-9a-f]{32}$/);
    expect(document?.sizeBytes).toBe(BigInt(buffer.length));
    expect(document?.pageCount).toBe(1);

    const chunks = await prisma.chunk.findMany({
      where: { docId: result.documentId },
      orderBy: { chunkIndex: 'asc' },
    });
    const parents = chunks.filter((chunk) => chunk.parentId === null);
    const children = chunks.filter((chunk) => chunk.parentId !== null);
    expect(children).toHaveLength(result.chunkCount);
    expect(children.length).toBeGreaterThan(0);
    expect(parents.length).toBeGreaterThan(0);
    expect(children.every((chunk) => chunk.content.length <= 384)).toBe(true);
    expect(parents.every((chunk) => chunk.content.length <= 4096)).toBe(true);

    const chunksById = new Map(chunks.map((chunk) => [chunk.id, chunk]));
    for (const child of children) {
      const parent = chunksById.get(child.parentId ?? '');
      expect(parent).toBeDefined();
      expect(parent?.parentId).toBeNull();
      expect(parent?.content).toContain(child.content);
    }

    const stored = await storage.download(result.storageKey);
    expect(stored.equals(buffer)).toBe(true);

    await expect(
      service.ingest({
        kbId,
        title: 'T-008 duplicate',
        fileName: 'sample.pdf',
        fileType: 'pdf',
        buffer,
        classification: 1,
        aclGroupIds: [],
      }),
    ).rejects.toMatchObject({ code: 'DUPLICATE', documentId: result.documentId });
    await expect(
      service.ingest({
        kbId,
        title: 'T-008 duplicate',
        fileName: 'sample.pdf',
        fileType: 'pdf',
        buffer,
        classification: 1,
        aclGroupIds: [],
      }),
    ).rejects.toBeInstanceOf(DocumentValidationError);
    expect(await prisma.document.count({ where: { kbId, contentMd5: document?.contentMd5 } })).toBe(
      1,
    );

    const otherKbResult = await service.ingest({
      kbId: otherKbId,
      title: 'T-008 other KB',
      fileName: 'sample.pdf',
      fileType: 'pdf',
      buffer,
      classification: 1,
      aclGroupIds: [],
    });
    otherDocumentId = otherKbResult.documentId;
    otherStorageKey = otherKbResult.storageKey;
    expect(otherKbResult.chunkCount).toBeGreaterThan(0);
    expect(
      await prisma.document.count({
        where: { contentMd5: document?.contentMd5, kbId: { in: [kbId, otherKbId] } },
      }),
    ).toBe(2);
  });

  it('persists multiple parents and links every child to the right parent', async () => {
    const repository = moduleRef.get<IngestRepository>(INGEST_REPOSITORY);
    const paragraph = Array.from(
      { length: 40 },
      (_, index) => `第${index}条：员工每年享有带薪年假。`,
    ).join('');
    const markdown = ['# 多父块手册', ...Array.from({ length: 40 }, () => paragraph)].join('\n\n');
    const parentChunks = chunkMarkdownParentChild(markdown);
    expect(parentChunks.length).toBeGreaterThan(1);

    const rows: NewChunkRow[] = [];
    for (const parent of parentChunks) {
      const parentIndex = rows.length;
      rows.push({ content: parent.content, parentIndex: null });
      for (const child of parent.children) {
        rows.push({ content: child.content, parentIndex });
      }
    }

    const id = randomUUID();
    multiParentDocumentId = id;
    await repository.createDocumentWithChunks({
      document: {
        id,
        kbId,
        title: '多父块测试',
        sourceUri: `test/${id}`,
        classification: 1,
        aclGroupIds: [],
        contentMd5: id.replace(/-/g, '').padEnd(32, '0').slice(0, 32),
        sizeBytes: 0n,
        pageCount: null,
      },
      chunks: rows,
    });

    const stored = await prisma.chunk.findMany({ where: { docId: id } });
    const parents = stored.filter((chunk) => chunk.parentId === null);
    const children = stored.filter((chunk) => chunk.parentId !== null);
    expect(parents).toHaveLength(parentChunks.length);
    expect(children.length).toBeGreaterThan(parents.length);

    for (const child of children) {
      const parent = parents.find((candidate) => candidate.id === child.parentId);
      expect(parent).toBeDefined();
      expect(parent?.parentId).toBeNull();
      expect(parent?.content).toContain(child.content);
    }
  });
});
