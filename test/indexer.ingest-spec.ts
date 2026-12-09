import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import { EMBEDDING_PROVIDER } from '../src/infrastructure/model/embedding-provider.port';
import { EMBEDDING_INDEXER_REPOSITORY } from '../src/modules/ingest/embedding-indexer.repository';
import { EmbeddingIndexerService } from '../src/modules/ingest/embedding-indexer.service';
import { PrismaEmbeddingIndexerRepository } from '../src/modules/ingest/prisma-embedding-indexer.repository';

const DIMENSION = 1024;

describe('Embedding indexer', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: EmbeddingIndexerService;
  let embedBatch: ReturnType<typeof vi.fn>;
  let departmentId: string;
  let employeeId: string;
  let kbId: string;
  const documentIds: string[] = [];

  beforeAll(async () => {
    embedBatch = vi
      .fn()
      .mockImplementation((texts: string[]) =>
        Promise.resolve(
          texts.map((text) => (text.includes('bad-dimension') ? [1, 2, 3] : vector())),
        ),
      );

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, EmbeddingModule],
      providers: [
        EmbeddingIndexerService,
        { provide: EMBEDDING_INDEXER_REPOSITORY, useClass: PrismaEmbeddingIndexerRepository },
      ],
    })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({
        embed: async (text: string) => {
          const embeddings = await (embedBatch as (texts: string[]) => Promise<number[][]>)([text]);
          return embeddings[0] ?? [];
        },
        embedBatch: (texts: string[]) =>
          (embedBatch as (texts: string[]) => Promise<number[][]>)(texts),
      })
      .compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(EmbeddingIndexerService);

    departmentId = randomUUID();
    employeeId = randomUUID();
    kbId = randomUUID();

    await prisma.department.create({
      data: {
        id: departmentId,
        parentId: null,
        path: `/test/${departmentId}`,
        name: 'T-017 Department',
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.employee.create({
      data: {
        id: employeeId,
        unionId: `union-${employeeId}`,
        name: 'T-017 User',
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
        name: `T-017 KB ${kbId}`,
        ownerDeptId: departmentId,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employeeId,
      },
    });
  });

  afterAll(async () => {
    for (const id of documentIds) {
      await prisma.document.delete({ where: { id } }).catch(() => undefined);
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

  it('indexes 205 child chunks in batches of 100 and is idempotent', async () => {
    const documentId = await createDocumentWithChildren(205);
    documentIds.push(documentId);

    const result = await service.indexDocument(documentId);

    expect(result).toEqual({ indexed: 205, batches: 3 });
    expect(embedBatch.mock.calls.map(([texts]) => (texts as string[]).length)).toEqual([
      100, 100, 5,
    ]);

    const embeddings = await prisma.embedding.findMany({
      where: { chunkId: { in: await childIds(documentId) } },
      orderBy: { chunkId: 'asc' },
    });
    expect(embeddings).toHaveLength(205);
    expect(embeddings.every((row) => row.dimension === DIMENSION)).toBe(true);
    expect(embeddings.every((row) => row.content.startsWith('chunk content'))).toBe(true);

    await service.indexDocument(documentId);
    expect(
      await prisma.embedding.count({ where: { chunkId: { in: await childIds(documentId) } } }),
    ).toBe(205);
  });

  it('rejects a dimension mismatch without writing that document', async () => {
    const documentId = await createDocumentWithChildren(1, 'bad-dimension');
    documentIds.push(documentId);

    await expect(service.indexDocument(documentId)).rejects.toThrowError(/dimension/);

    const children = await childIds(documentId);
    expect(await prisma.embedding.count({ where: { chunkId: { in: children } } })).toBe(0);
  });

  async function createDocumentWithChildren(
    count: number,
    prefix = 'chunk content',
  ): Promise<string> {
    const documentId = randomUUID();
    await prisma.document.create({
      data: {
        id: documentId,
        kbId,
        title: 'T-017 document',
        sourceUri: `test/${documentId}`,
        classification: 1,
        aclGroupIds: [],
        derivedFrom: [],
        status: 'completed',
      },
    });
    await prisma.chunk.create({
      data: {
        docId: documentId,
        kbId,
        parentId: null,
        chunkIndex: 0,
        content: 'parent',
        aclGroupIds: [],
        classification: 1,
      },
    });
    await prisma.chunk.createMany({
      data: Array.from({ length: count }, (_, index) => ({
        docId: documentId,
        kbId,
        parentId: null,
        chunkIndex: index + 1,
        content: `${prefix} ${index}`,
        aclGroupIds: [],
        classification: 1,
      })),
    });
    // Children need a parent link; the parent row above is patched after creation.
    const parent = await prisma.chunk.findFirstOrThrow({
      where: { docId: documentId, chunkIndex: 0 },
    });
    await prisma.chunk.updateMany({
      where: { docId: documentId, chunkIndex: { gt: 0 } },
      data: { parentId: parent.id },
    });
    return documentId;
  }

  async function childIds(documentId: string): Promise<string[]> {
    const chunks = await prisma.chunk.findMany({
      where: { docId: documentId, parentId: { not: null } },
      select: { id: true },
    });
    return chunks.map((chunk) => chunk.id);
  }
});

function vector(): number[] {
  return Array.from({ length: DIMENSION }, (_, index) => (index % 10) / 10);
}
