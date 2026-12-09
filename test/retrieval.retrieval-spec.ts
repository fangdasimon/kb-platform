import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../src/infrastructure/model/embedding-provider.port';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

function fakeEmbedding(text: string): number[] {
  const vector = new Array<number>(1024).fill(0);
  if (text.includes('first')) {
    vector[0] = 1;
  } else if (text.includes('second')) {
    vector[1] = 1;
  } else if (text.includes('third')) {
    vector[2] = 1;
  } else {
    vector[3] = 1;
  }
  return vector;
}

describe('Minimal retrieval', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: RetrievalService;
  let departmentId: string;
  let employeeId: string;
  let kbId: string;
  let documentId: string;
  let otherKbId: string;
  let otherDocumentId: string;
  let otherChunkId: string;
  let chineseChunkId: string;
  let highRelevanceChunkId: string;
  let otherChineseChunkId: string;
  const chunkIds: string[] = [];

  beforeAll(async () => {
    const provider: EmbeddingProvider = {
      embed: (text: string) => Promise.resolve(fakeEmbedding(text)),
      embedBatch: (texts: string[]) => Promise.resolve(texts.map(fakeEmbedding)),
    };

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, EmbeddingModule, RetrievalModule],
    })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue(provider)
      .compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(RetrievalService);

    departmentId = randomUUID();
    employeeId = randomUUID();
    kbId = randomUUID();
    documentId = randomUUID();
    otherKbId = randomUUID();
    otherDocumentId = randomUUID();
    otherChunkId = randomUUID();

    await prisma.department.create({
      data: {
        id: departmentId,
        parentId: null,
        path: `/test/${departmentId}`,
        name: 'T-009 Department',
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.employee.create({
      data: {
        id: employeeId,
        unionId: `union-${employeeId}`,
        name: 'T-009 User',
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
        name: `T-009 KB ${kbId}`,
        ownerDeptId: departmentId,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employeeId,
      },
    });
    await prisma.document.create({
      data: {
        id: documentId,
        kbId,
        title: 'T-009 document',
        sourceUri: 'test/t009-source',
        classification: 1,
        aclGroupIds: [],
        derivedFrom: [],
        status: 'completed',
      },
    });

    for (const content of ['first chunk', 'second chunk', 'third chunk']) {
      const chunkId = randomUUID();
      const chunkIndex = chunkIds.length;
      await prisma.chunk.create({
        data: {
          id: chunkId,
          docId: documentId,
          kbId,
          chunkIndex,
          content,
          aclGroupIds: [],
          classification: 1,
        },
      });
      chunkIds.push(chunkId);
    }

    for (const [index, chunkId] of chunkIds.entries()) {
      await service.indexChunk({
        chunkId,
        kbId,
        content: ['first chunk', 'second chunk', 'third chunk'][index] ?? '',
        aclGroupIds: [],
        classification: 1,
      });
    }

    chineseChunkId = randomUUID();
    await prisma.chunk.create({
      data: {
        id: chineseChunkId,
        docId: documentId,
        kbId,
        chunkIndex: chunkIds.length,
        content: '员工每年享有带薪年假，需提前申请。',
        aclGroupIds: [],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: chineseChunkId,
      kbId,
      content: '员工每年享有带薪年假，需提前申请。',
      aclGroupIds: [],
      classification: 1,
    });

    highRelevanceChunkId = randomUUID();
    await prisma.chunk.create({
      data: {
        id: highRelevanceChunkId,
        docId: documentId,
        kbId,
        chunkIndex: chunkIds.length + 1,
        content: '年假、年假、年假、年假、年假、年假。',
        aclGroupIds: [],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: highRelevanceChunkId,
      kbId,
      content: '年假、年假、年假、年假、年假、年假。',
      aclGroupIds: [],
      classification: 1,
    });

    await prisma.knowledgeBase.create({
      data: {
        id: otherKbId,
        name: `T-009 Other KB ${otherKbId}`,
        ownerDeptId: departmentId,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employeeId,
      },
    });
    await prisma.document.create({
      data: {
        id: otherDocumentId,
        kbId: otherKbId,
        title: 'T-009 other document',
        sourceUri: 'test/t009-other-source',
        classification: 1,
        aclGroupIds: [],
        derivedFrom: [],
        status: 'completed',
      },
    });
    await prisma.chunk.create({
      data: {
        id: otherChunkId,
        docId: otherDocumentId,
        kbId: otherKbId,
        chunkIndex: 0,
        content: 'first chunk from another kb',
        aclGroupIds: [],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: otherChunkId,
      kbId: otherKbId,
      content: 'first chunk from another kb',
      aclGroupIds: [],
      classification: 1,
    });

    otherChineseChunkId = randomUUID();
    await prisma.chunk.create({
      data: {
        id: otherChineseChunkId,
        docId: otherDocumentId,
        kbId: otherKbId,
        chunkIndex: 1,
        content: '其他知识库的年假规定。',
        aclGroupIds: [],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: otherChineseChunkId,
      kbId: otherKbId,
      content: '其他知识库的年假规定。',
      aclGroupIds: [],
      classification: 1,
    });
  });

  afterAll(async () => {
    if (otherDocumentId) {
      await prisma.document.delete({ where: { id: otherDocumentId } }).catch(() => undefined);
    }
    if (otherKbId) {
      await prisma.knowledgeBase.delete({ where: { id: otherKbId } }).catch(() => undefined);
    }
    if (documentId) {
      await prisma.document.delete({ where: { id: documentId } }).catch(() => undefined);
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

  it('ranks Chinese BM25 hits by ParadeDB score and isolates the KB', async () => {
    const results = await service.searchKeyword('年假', kbId, 3);

    expect(results.map((result) => result.chunkId)).toEqual([highRelevanceChunkId, chineseChunkId]);
    expect(results[0]?.score).toBeGreaterThan(results[1]?.score ?? 0);
    expect(results[0]?.score).toBeGreaterThan(0);
    expect(results[0]?.documentId).toBe(documentId);
    expect(results[0]?.documentTitle).toBe('T-009 document');
    expect(results[0]?.content).toContain('年假');
    expect(results.map((result) => result.chunkId)).not.toContain(otherChineseChunkId);

    const otherKbResults = await service.searchKeyword('年假', otherKbId, 3);
    expect(otherKbResults.map((result) => result.chunkId)).toEqual([otherChineseChunkId]);

    expect(await service.searchKeyword('不存在的词', kbId, 3)).toEqual([]);
  });

  it('keeps English keyword search inside the requested KB', async () => {
    const kbResults = await service.searchKeyword('first', kbId, 10);
    expect(kbResults.map((result) => result.chunkId)).not.toContain(otherChunkId);

    const otherKbResults = await service.searchKeyword('first', otherKbId, 10);
    expect(otherKbResults.map((result) => result.chunkId)).toEqual([otherChunkId]);
  });

  it('returns the top three chunks for a query in the requested KB only', async () => {
    const results = await service.search('first', kbId, 3);

    expect(results).toHaveLength(3);
    expect(results[0]?.chunkId).toBe(chunkIds[0]);
    expect(results[0]?.documentId).toBe(documentId);
    expect(results[0]?.documentTitle).toBe('T-009 document');
    expect(results[0]?.similarity).toBeGreaterThan(0.99);
    expect(results.map((result) => result.chunkId)).toEqual(expect.arrayContaining(chunkIds));
    expect(results.map((result) => result.chunkId)).not.toContain(otherChunkId);

    const otherResults = await service.search('first', otherKbId, 3);
    expect(otherResults[0]?.chunkId).toBe(otherChunkId);
  });
});
