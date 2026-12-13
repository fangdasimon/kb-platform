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
import { ContextService } from '../src/modules/retrieval/context.service';
import { MmrService } from '../src/modules/retrieval/mmr.service';
import { PrismaRetrievalRepository } from '../src/modules/retrieval/prisma-retrieval.repository';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

function fakeEmbedding(text: string): number[] {
  const vector = new Array<number>(1024).fill(0);
  if (text === 'boundary') {
    vector[9] = 1;
  } else if (text.includes('boundary-low')) {
    vector[9] = 0.14;
    vector[10] = Math.sqrt(1 - 0.14 * 0.14);
  } else if (text.includes('boundary-high')) {
    vector[9] = 0.16;
    vector[10] = Math.sqrt(1 - 0.16 * 0.16);
  } else if (text.includes('near-acl')) {
    vector[6] = 1;
  } else if (text.includes('far-acl')) {
    vector[6] = 0.8;
    vector[7] = 0.6;
  } else if (text.includes('first')) {
    vector[0] = 1;
  } else if (text.includes('second')) {
    vector[1] = 1;
  } else if (text.includes('third')) {
    vector[2] = 1;
  } else if (text.includes('alpha')) {
    vector[4] = 1;
  } else if (text.includes('mmr-dup')) {
    vector[12] = 1;
  } else if (text.includes('mmr-distinct')) {
    vector[13] = 1;
  } else if (text.includes('beta')) {
    vector[5] = 1;
  } else if (text.includes('orthogonal')) {
    vector[100] = 1;
  } else {
    vector[3] = 1;
  }
  return vector;
}

const TEST_ACL_GROUP = '00000000-0000-4000-8000-0000000000f1';
const defaultScope = { aclGroupIds: [TEST_ACL_GROUP], maxClassification: 2 };

describe('Minimal retrieval', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: RetrievalService;
  let mmrService: MmrService;
  let contextService: ContextService;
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
  let aclGroupA: string;
  let aclGroupB: string;
  let aclDocumentAId: string;
  let aclDocumentBId: string;
  let aclChunkAId: string;
  let aclChunkBId: string;
  let downpushUserGroup: string;
  let downpushOtherGroup: string;
  let downpushDocumentXId: string;
  let downpushDocumentYId: string;
  let downpushDocumentZId: string;
  let downpushChunkXId: string;
  let downpushChunkYId: string;
  let downpushChunkZId: string;
  let boundaryDocumentId: string;
  let boundaryLowChunkId: string;
  let boundaryHighChunkId: string;
  let mmrDocumentId: string;
  let mmrDupAChunkId: string;
  let mmrDupBChunkId: string;
  let mmrDistinctChunkId: string;
  let contextDocumentId: string;
  let contextParentChunkId: string;
  let contextChildChunkId: string;
  let contextParent2ChunkId: string;
  let contextChild2ChunkId: string;
  let codeDocumentId: string;
  let codeChunkId: string;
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
    mmrService = moduleRef.get(MmrService);
    contextService = moduleRef.get(ContextService);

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
        aclGroupIds: [TEST_ACL_GROUP],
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
          aclGroupIds: [TEST_ACL_GROUP],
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
        aclGroupIds: [TEST_ACL_GROUP],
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
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: chineseChunkId,
      kbId,
      content: '员工每年享有带薪年假，需提前申请。',
      aclGroupIds: [TEST_ACL_GROUP],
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
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: highRelevanceChunkId,
      kbId,
      content: '年假、年假、年假、年假、年假、年假。',
      aclGroupIds: [TEST_ACL_GROUP],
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
        aclGroupIds: [TEST_ACL_GROUP],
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
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: otherChunkId,
      kbId: otherKbId,
      content: 'first chunk from another kb',
      aclGroupIds: [TEST_ACL_GROUP],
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
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: otherChineseChunkId,
      kbId: otherKbId,
      content: '其他知识库的年假规定。',
      aclGroupIds: [TEST_ACL_GROUP],
      classification: 1,
    });

    aclGroupA = randomUUID();
    aclGroupB = randomUUID();
    aclDocumentAId = randomUUID();
    aclDocumentBId = randomUUID();
    aclChunkAId = randomUUID();
    aclChunkBId = randomUUID();

    await prisma.document.create({
      data: {
        id: aclDocumentAId,
        kbId,
        title: 'ACL alpha document',
        sourceUri: 'test/t023-alpha',
        classification: 2,
        aclGroupIds: [aclGroupA],
        derivedFrom: [],
        status: 'completed',
      },
    });
    await prisma.document.create({
      data: {
        id: aclDocumentBId,
        kbId,
        title: 'ACL beta document',
        sourceUri: 'test/t023-beta',
        classification: 1,
        aclGroupIds: [aclGroupB],
        derivedFrom: [],
        status: 'completed',
      },
    });

    for (const [chunkId, documentId, content, aclGroupIds, classification] of [
      [aclChunkAId, aclDocumentAId, 'alpha confidential policy', [aclGroupA], 2],
      [aclChunkBId, aclDocumentBId, 'beta policy', [aclGroupB], 1],
    ] as const) {
      await prisma.chunk.create({
        data: {
          id: chunkId,
          docId: documentId,
          kbId,
          chunkIndex: 0,
          content,
          aclGroupIds: [...aclGroupIds],
          classification,
        },
      });
      await service.indexChunk({
        chunkId,
        kbId,
        content,
        aclGroupIds: [...aclGroupIds],
        classification,
      });
    }

    // Two nearest chunks are inaccessible to `downpushUserGroup`; a farther
    // chunk is accessible. A down-pushed ACL filter must still return the far
    // chunk, while a post-filter would have discarded the topK first.
    downpushUserGroup = randomUUID();
    downpushOtherGroup = randomUUID();
    downpushDocumentXId = randomUUID();
    downpushDocumentYId = randomUUID();
    downpushDocumentZId = randomUUID();
    downpushChunkXId = randomUUID();
    downpushChunkYId = randomUUID();
    downpushChunkZId = randomUUID();

    for (const [documentId, title, chunkId, content, aclGroupIds] of [
      [
        downpushDocumentXId,
        'ACL near X',
        downpushChunkXId,
        'near-acl 政策 政策 政策',
        [downpushOtherGroup],
      ],
      [
        downpushDocumentYId,
        'ACL near Y',
        downpushChunkYId,
        'near-acl 政策 政策 政策',
        [downpushOtherGroup],
      ],
      [downpushDocumentZId, 'ACL far Z', downpushChunkZId, 'far-acl 政策', [downpushUserGroup]],
    ] as const) {
      await prisma.document.create({
        data: {
          id: documentId,
          kbId,
          title,
          sourceUri: `test/t023-${documentId}`,
          classification: 1,
          aclGroupIds: [...aclGroupIds],
          derivedFrom: [],
          status: 'completed',
        },
      });
      await prisma.chunk.create({
        data: {
          id: chunkId,
          docId: documentId,
          kbId,
          chunkIndex: 0,
          content,
          aclGroupIds: [...aclGroupIds],
          classification: 1,
        },
      });
      await service.indexChunk({
        chunkId,
        kbId,
        content,
        aclGroupIds: [...aclGroupIds],
        classification: 1,
      });
    }

    boundaryDocumentId = randomUUID();
    boundaryLowChunkId = randomUUID();
    boundaryHighChunkId = randomUUID();
    await prisma.document.create({
      data: {
        id: boundaryDocumentId,
        kbId,
        title: 'Threshold boundary document',
        sourceUri: 'test/t023-boundary',
        classification: 1,
        aclGroupIds: [TEST_ACL_GROUP],
        derivedFrom: [],
        status: 'completed',
      },
    });
    for (const [chunkId, chunkIndex, content] of [
      [boundaryLowChunkId, 0, 'boundary-low text'],
      [boundaryHighChunkId, 1, 'boundary-high text'],
    ] as const) {
      await prisma.chunk.create({
        data: {
          id: chunkId,
          docId: boundaryDocumentId,
          kbId,
          chunkIndex,
          content,
          aclGroupIds: [TEST_ACL_GROUP],
          classification: 1,
        },
      });
      await service.indexChunk({
        chunkId,
        kbId,
        content,
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      });
    }

    codeDocumentId = randomUUID();
    codeChunkId = randomUUID();
    const codeContent = '制度编号 CMP-HR-001 报销额度与申请流程。';
    await prisma.document.create({
      data: {
        id: codeDocumentId,
        kbId,
        title: '编号检索文档',
        sourceUri: 'test/t024-code',
        classification: 1,
        aclGroupIds: [TEST_ACL_GROUP],
        derivedFrom: [],
        status: 'completed',
      },
    });
    await prisma.chunk.create({
      data: {
        id: codeChunkId,
        docId: codeDocumentId,
        kbId,
        chunkIndex: 0,
        content: codeContent,
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: codeChunkId,
      kbId,
      content: codeContent,
      aclGroupIds: [TEST_ACL_GROUP],
      classification: 1,
    });

    mmrDocumentId = randomUUID();
    mmrDupAChunkId = randomUUID();
    mmrDupBChunkId = randomUUID();
    mmrDistinctChunkId = randomUUID();
    await prisma.document.create({
      data: {
        id: mmrDocumentId,
        kbId,
        title: 'MMR 文档',
        sourceUri: 'test/t027-mmr',
        classification: 1,
        aclGroupIds: [TEST_ACL_GROUP],
        derivedFrom: [],
        status: 'completed',
      },
    });
    for (const [chunkId, chunkIndex, content] of [
      [mmrDupAChunkId, 0, 'mmr-dup a'],
      [mmrDupBChunkId, 1, 'mmr-dup b'],
      [mmrDistinctChunkId, 2, 'mmr-distinct c'],
    ] as const) {
      await prisma.chunk.create({
        data: {
          id: chunkId,
          docId: mmrDocumentId,
          kbId,
          chunkIndex,
          content,
          aclGroupIds: [TEST_ACL_GROUP],
          classification: 1,
        },
      });
      await service.indexChunk({
        chunkId,
        kbId,
        content,
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      });
    }

    contextDocumentId = randomUUID();
    contextParentChunkId = randomUUID();
    contextChildChunkId = randomUUID();
    contextParent2ChunkId = randomUUID();
    contextChild2ChunkId = randomUUID();
    await prisma.document.create({
      data: {
        id: contextDocumentId,
        kbId,
        title: '父块文档',
        sourceUri: 'test/t028-parent',
        classification: 1,
        aclGroupIds: [TEST_ACL_GROUP],
        derivedFrom: [],
        status: 'completed',
      },
    });
    await prisma.chunk.create({
      data: {
        id: contextParentChunkId,
        docId: contextDocumentId,
        kbId,
        parentId: null,
        chunkIndex: 0,
        content: `父块完整内容 ${'P'.repeat(400)}`,
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await prisma.chunk.create({
      data: {
        id: contextChildChunkId,
        docId: contextDocumentId,
        kbId,
        parentId: contextParentChunkId,
        chunkIndex: 1,
        content: 'child hit content',
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: contextChildChunkId,
      kbId,
      content: 'child hit content',
      aclGroupIds: [TEST_ACL_GROUP],
      classification: 1,
    });

    await prisma.chunk.create({
      data: {
        id: contextParent2ChunkId,
        docId: contextDocumentId,
        kbId,
        parentId: null,
        chunkIndex: 2,
        content: `第二父块内容 ${'Q'.repeat(400)}`,
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await prisma.chunk.create({
      data: {
        id: contextChild2ChunkId,
        docId: contextDocumentId,
        kbId,
        parentId: contextParent2ChunkId,
        chunkIndex: 3,
        content: 'second child hit content',
        aclGroupIds: [TEST_ACL_GROUP],
        classification: 1,
      },
    });
    await service.indexChunk({
      chunkId: contextChild2ChunkId,
      kbId,
      content: 'second child hit content',
      aclGroupIds: [TEST_ACL_GROUP],
      classification: 1,
    });
  });

  afterAll(async () => {
    const aclDocumentIds = [
      aclDocumentAId,
      aclDocumentBId,
      downpushDocumentXId,
      downpushDocumentYId,
      downpushDocumentZId,
      boundaryDocumentId,
      codeDocumentId,
      mmrDocumentId,
      contextDocumentId,
    ].filter((id) => id !== undefined);

    if (aclDocumentIds.length > 0) {
      await prisma.document
        .deleteMany({ where: { id: { in: aclDocumentIds } } })
        .catch(() => undefined);
    }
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
    const results = await service.searchKeyword('年假', kbId, 3, defaultScope);

    expect(results.map((result) => result.chunkId)).toEqual([highRelevanceChunkId, chineseChunkId]);
    expect(results[0]?.score).toBeGreaterThan(results[1]?.score ?? 0);
    expect(results[0]?.score).toBeGreaterThan(0);
    expect(results[0]?.documentId).toBe(documentId);
    expect(results[0]?.documentTitle).toBe('T-009 document');
    expect(results[0]?.content).toContain('年假');
    expect(results.map((result) => result.chunkId)).not.toContain(otherChineseChunkId);

    const otherKbResults = await service.searchKeyword('年假', otherKbId, 3, defaultScope);
    expect(otherKbResults.map((result) => result.chunkId)).toEqual([otherChineseChunkId]);

    expect(await service.searchKeyword('不存在的词', kbId, 3, defaultScope)).toEqual([]);
  });

  it('keeps English keyword search inside the requested KB', async () => {
    const kbResults = await service.searchKeyword('first', kbId, 10, defaultScope);
    expect(kbResults.map((result) => result.chunkId)).not.toContain(otherChunkId);

    const otherKbResults = await service.searchKeyword('first', otherKbId, 10, defaultScope);
    expect(otherKbResults.map((result) => result.chunkId)).toEqual([otherChunkId]);
  });

  it('returns only chunks above the similarity threshold in the requested KB', async () => {
    const results = await service.search('first', kbId, 3, defaultScope);

    // The other two chunks are orthogonal to the query (similarity 0), so the
    // 0.15 threshold drops them instead of padding the list to topK.
    expect(results).toHaveLength(1);
    expect(results[0]?.chunkId).toBe(chunkIds[0]);
    expect(results[0]?.documentId).toBe(documentId);
    expect(results[0]?.documentTitle).toBe('T-009 document');
    expect(results[0]?.similarity).toBeGreaterThan(0.99);
    expect(results.map((result) => result.chunkId)).not.toContain(otherChunkId);

    const otherResults = await service.search('first', otherKbId, 3, defaultScope);
    expect(otherResults[0]?.chunkId).toBe(otherChunkId);
  });

  it('pushes ACL groups and classification into vector search', async () => {
    const allowed = await service.search('alpha', kbId, 10, {
      aclGroupIds: [aclGroupA],
      maxClassification: 2,
    });
    expect(allowed.map((result) => result.chunkId)).toEqual([aclChunkAId]);

    const wrongGroup = await service.search('alpha', kbId, 10, {
      aclGroupIds: [aclGroupB],
      maxClassification: 2,
    });
    expect(wrongGroup).toEqual([]);

    const lowClearance = await service.search('alpha', kbId, 10, {
      aclGroupIds: [aclGroupA],
      maxClassification: 1,
    });
    expect(lowClearance).toEqual([]);

    const noGroups = await service.search('alpha', kbId, 10, {
      aclGroupIds: [],
      maxClassification: 2,
    });
    expect(noGroups).toEqual([]);

    const beta = await service.search('beta', kbId, 10, {
      aclGroupIds: [aclGroupB],
      maxClassification: 1,
    });
    expect(beta.map((result) => result.chunkId)).toEqual([aclChunkBId]);
    expect(beta[0]?.documentId).toBe(aclDocumentBId);
  });

  it('probes only documents outside the caller scope', async () => {
    const allowed = await service.probeDeniedDocuments('alpha', kbId, {
      aclGroupIds: [aclGroupA],
      maxClassification: 2,
    });
    expect(allowed.map((match) => match.documentId)).not.toContain(aclDocumentAId);

    const denied = await service.probeDeniedDocuments('alpha', kbId, {
      aclGroupIds: [aclGroupB],
      maxClassification: 2,
    });
    expect(denied.map((match) => match.documentId)).toContain(aclDocumentAId);
  });

  it('drops vector results below the similarity threshold', async () => {
    const results = await service.search('orthogonal', kbId, 10, defaultScope);

    expect(results).toEqual([]);
  });

  it('keeps a farther accessible chunk when the nearest topK are inaccessible', async () => {
    const inaccessible = await service.search('near-acl', kbId, 2, {
      aclGroupIds: [downpushOtherGroup],
      maxClassification: 1,
    });
    expect([...inaccessible.map((result) => result.chunkId)].sort()).toEqual(
      [downpushChunkXId, downpushChunkYId].sort(),
    );

    // A post-filter would take the two similarity-1 chunks above, discard both,
    // and return nothing. The ACL filter inside the query must surface Z instead.
    const accessible = await service.search('near-acl', kbId, 2, {
      aclGroupIds: [downpushUserGroup],
      maxClassification: 1,
    });
    expect(accessible.map((result) => result.chunkId)).toEqual([downpushChunkZId]);
    expect(accessible[0]?.similarity).toBeCloseTo(0.8, 2);
  });

  it('applies the threshold boundary between 0.14 and 0.16 similarity', async () => {
    const results = await service.search('boundary', kbId, 10, defaultScope);

    expect(results.map((result) => result.chunkId)).toEqual([boundaryHighChunkId]);
    expect(results[0]?.similarity).toBeCloseTo(0.16, 2);
  });

  it('pushes ACL groups and classification into keyword search', async () => {
    const allowed = await service.searchKeyword('alpha', kbId, 10, {
      aclGroupIds: [aclGroupA],
      maxClassification: 2,
    });
    expect(allowed.map((result) => result.chunkId)).toEqual([aclChunkAId]);
    expect(allowed[0]?.documentId).toBe(aclDocumentAId);

    const wrongGroup = await service.searchKeyword('alpha', kbId, 10, {
      aclGroupIds: [aclGroupB],
      maxClassification: 2,
    });
    expect(wrongGroup).toEqual([]);

    const lowClearance = await service.searchKeyword('alpha', kbId, 10, {
      aclGroupIds: [aclGroupA],
      maxClassification: 1,
    });
    expect(lowClearance).toEqual([]);

    const noGroups = await service.searchKeyword('alpha', kbId, 10, {
      aclGroupIds: [],
      maxClassification: 2,
    });
    expect(noGroups).toEqual([]);

    const beta = await service.searchKeyword('beta', kbId, 10, {
      aclGroupIds: [aclGroupB],
      maxClassification: 1,
    });
    expect(beta.map((result) => result.chunkId)).toEqual([aclChunkBId]);
  });

  it('matches document codes and proper nouns by keyword', async () => {
    const results = await service.searchKeyword('CMP-HR-001', kbId, 10, defaultScope);

    expect(results.map((result) => result.chunkId)).toContain(codeChunkId);
    expect(results[0]?.documentId).toBe(codeDocumentId);
  });

  it('filters keyword results by the requested score threshold', async () => {
    const matches = await service.searchKeyword('年假', kbId, 10, defaultScope);
    expect(matches.length).toBeGreaterThan(0);

    // The default 0.3 is asserted in the unit test; a threshold just above the
    // observed top score proves the SQL applies the cutoff to real matches.
    const topScore = matches[0]?.score ?? 0;
    const filtered = await service.searchKeyword('年假', kbId, 10, defaultScope, topScore + 1);
    expect(filtered).toEqual([]);
  });

  it('keeps a lower-scoring accessible chunk when the top keyword hits are inaccessible', async () => {
    const inaccessible = await service.searchKeyword('政策', kbId, 2, {
      aclGroupIds: [downpushOtherGroup],
      maxClassification: 1,
    });
    expect([...inaccessible.map((result) => result.chunkId)].sort()).toEqual(
      [downpushChunkXId, downpushChunkYId].sort(),
    );

    // A post-filter would take X/Y (higher term frequency), discard both, and
    // return nothing; the down-pushed ACL filter must surface Z instead.
    const accessible = await service.searchKeyword('政策', kbId, 2, {
      aclGroupIds: [downpushUserGroup],
      maxClassification: 1,
    });
    expect(accessible.map((result) => result.chunkId)).toEqual([downpushChunkZId]);
  });

  it('fuses vector and keyword recall inside the requested KB', async () => {
    const fused = await service.hybridSearch('年假', kbId, 5, defaultScope);

    expect(fused.map((result) => result.chunkId)).toEqual(
      expect.arrayContaining([highRelevanceChunkId, chineseChunkId]),
    );
    expect(fused.map((result) => result.chunkId)).not.toContain(otherChineseChunkId);
    expect(fused[0]?.rrfScore).toBeGreaterThan(0);
  });

  it('dedupes same-document chunks and keeps a diverse document', async () => {
    const repository = new PrismaRetrievalRepository(prisma);
    const chunkIds = [mmrDupAChunkId, mmrDupBChunkId, mmrDistinctChunkId];
    const embeddings = await repository.findEmbeddings(chunkIds, 1024);

    expect(embeddings.size).toBe(3);
    expect(embeddings.get(mmrDupAChunkId)).toHaveLength(1024);

    const candidates = [
      { chunkId: mmrDupAChunkId, rrfScore: 0.03, rerankScore: 0.9 },
      { chunkId: mmrDupBChunkId, rrfScore: 0.02, rerankScore: 0.88 },
      { chunkId: mmrDistinctChunkId, rrfScore: 0.01, rerankScore: 0.85 },
    ].map(({ chunkId, rrfScore, rerankScore }) => ({
      chunkId,
      documentId: chunkId === mmrDistinctChunkId ? contextDocumentId : mmrDocumentId,
      documentTitle: 'MMR 文档',
      content: chunkId,
      parentId: null,
      chunkIndex: 0,
      rrfScore,
      rerankScore,
    }));

    const selected = await mmrService.select(candidates, { topN: 3 });

    // Duplicate chunks share one document and collapse to the best one; the
    // distinct document survives instead of being crowded out.
    expect(selected.map((candidate) => candidate.chunkId)).toEqual([
      mmrDupAChunkId,
      mmrDistinctChunkId,
    ]);
  });

  it('replaces a child hit with its parent content', async () => {
    const contexts = await contextService.expand(
      [
        {
          chunkId: contextChildChunkId,
          documentId: contextDocumentId,
          documentTitle: '父块文档',
          content: 'child hit content',
          parentId: contextParentChunkId,
          chunkIndex: 1,
          rrfScore: 0.02,
          rerankScore: 0.9,
          compositeScore: 0.9,
        },
      ],
      defaultScope,
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkId).toBe(contextChildChunkId);
    expect(contexts[0]?.content).toContain('父块完整内容');
    expect(contexts[0]?.content).not.toBe('child hit content');
  });

  it('merges two adjacent parent sections in the stored chunk layout', async () => {
    const contexts = await contextService.expand(
      [
        {
          chunkId: contextChildChunkId,
          documentId: contextDocumentId,
          documentTitle: '父块文档',
          content: 'child hit content',
          parentId: contextParentChunkId,
          chunkIndex: 1,
          rrfScore: 0.02,
          rerankScore: 0.9,
          compositeScore: 0.9,
        },
        {
          chunkId: contextChild2ChunkId,
          documentId: contextDocumentId,
          documentTitle: '父块文档',
          content: 'second child hit content',
          parentId: contextParent2ChunkId,
          chunkIndex: 3,
          rrfScore: 0.01,
          rerankScore: 0.8,
          compositeScore: 0.8,
        },
      ],
      defaultScope,
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkIds).toEqual([contextChildChunkId, contextChild2ChunkId]);
    expect(contexts[0]?.content).toContain('父块完整内容');
    expect(contexts[0]?.content).toContain('第二父块内容');
  });
});
