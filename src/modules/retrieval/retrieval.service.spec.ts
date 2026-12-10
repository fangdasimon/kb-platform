import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import type { RetrievalScope } from './retrieval.repository';
import { RetrievalService } from './retrieval.service';

const config = { embeddingDim: 3 } as unknown as AppConfigService;
const scope: RetrievalScope = {
  aclGroupIds: ['00000000-0000-4000-8000-0000000000aa'],
  maxClassification: 2,
};

function createService(
  embedding: number[] = [1, 0, 0],
  results: { vector?: unknown[]; keyword?: unknown[] } = {},
) {
  const embed = vi.fn().mockResolvedValue(embedding);
  const indexEmbedding = vi.fn().mockResolvedValue(undefined);
  const searchByVector = vi.fn().mockResolvedValue(results.vector ?? []);
  const searchByKeyword = vi.fn().mockResolvedValue(results.keyword ?? []);
  const probeDeniedDocuments = vi.fn().mockResolvedValue([]);
  const findEmbeddings = vi.fn().mockResolvedValue(new Map());
  const findDocumentChunks = vi.fn().mockResolvedValue([]);
  const findDocumentHeaders = vi.fn().mockResolvedValue(new Map());

  const service = new RetrievalService(
    { embed, embedBatch: vi.fn().mockResolvedValue([embedding]) },
    {
      indexEmbedding,
      searchByVector,
      searchByKeyword,
      probeDeniedDocuments,
      findEmbeddings,
      findDocumentChunks,
      findDocumentHeaders,
    },
    config,
  );

  return { service, embed, indexEmbedding, searchByVector, searchByKeyword };
}

describe('RetrievalService', () => {
  it('embeds and indexes a chunk', async () => {
    const { service, embed, indexEmbedding } = createService();

    await service.indexChunk({
      chunkId: 'chunk-1',
      kbId: 'kb-1',
      content: 'annual leave',
      aclGroupIds: [],
      classification: 1,
    });

    expect(embed).toHaveBeenCalledWith('annual leave');
    expect(indexEmbedding).toHaveBeenCalledWith({
      chunkId: 'chunk-1',
      kbId: 'kb-1',
      content: 'annual leave',
      aclGroupIds: [],
      classification: 1,
      embedding: [1, 0, 0],
      dimension: 3,
    });
  });

  it('clamps the search limit to fifty and applies the vector threshold', async () => {
    const { service, searchByVector } = createService();

    await service.search('annual', 'kb-1', 99, scope);

    expect(searchByVector).toHaveBeenCalledWith({
      embedding: [1, 0, 0],
      dimension: 3,
      kbId: 'kb-1',
      limit: 50,
      minSimilarity: 0.15,
      scope,
    });
  });

  it('passes the ACL scope down to the repository', async () => {
    const { service, searchByVector } = createService();
    const scope = {
      aclGroupIds: ['00000000-0000-4000-8000-000000000001'],
      maxClassification: 2,
    };

    await service.search('annual', 'kb-1', 10, scope);

    expect(searchByVector).toHaveBeenCalledWith(expect.objectContaining({ scope }));
  });

  it('rejects an invalid ACL scope before embedding', async () => {
    const { service, embed } = createService();

    await expect(
      service.search('annual', 'kb-1', 10, {
        aclGroupIds: ['not-a-uuid'],
        maxClassification: 2,
      }),
    ).rejects.toThrowError(/acl group/i);
    await expect(
      service.search('annual', 'kb-1', 10, {
        aclGroupIds: [],
        maxClassification: 3,
      }),
    ).rejects.toThrowError(/classification/i);
    expect(embed).not.toHaveBeenCalled();
  });

  it('rejects an empty query', async () => {
    const { service, embed } = createService();

    await expect(service.search('   ', 'kb-1', 10, scope)).rejects.toThrowError(/query is empty/);
    expect(embed).not.toHaveBeenCalled();
  });

  it('rejects an empty kbId', async () => {
    const { service, embed } = createService();

    await expect(service.search('annual', ' ', 10, scope)).rejects.toThrowError(/kbId/);
    expect(embed).not.toHaveBeenCalled();
  });

  it('rejects an embedding with the wrong dimension', async () => {
    const { service, indexEmbedding } = createService([1, 0]);

    await expect(
      service.indexChunk({
        chunkId: 'chunk-1',
        kbId: 'kb-1',
        content: 'annual leave',
        aclGroupIds: [],
        classification: 1,
      }),
    ).rejects.toThrowError(/dimension/);
    expect(indexEmbedding).not.toHaveBeenCalled();
  });

  it('rejects a non-integer search limit', async () => {
    const { service } = createService();

    await expect(service.search('annual', 'kb-1', 1.5, scope)).rejects.toThrowError(/limit/);
  });

  it('delegates keyword search with a clamped limit and the BM25 threshold', async () => {
    const { service, searchByKeyword } = createService();

    await service.searchKeyword(' 年假 ', 'kb-1', 99, scope);

    expect(searchByKeyword).toHaveBeenCalledWith({
      query: '年假',
      kbId: 'kb-1',
      dimension: 3,
      limit: 50,
      minScore: 0.3,
      scope,
    });
  });

  it('rejects a negative keyword score threshold', async () => {
    const { service, searchByKeyword } = createService();

    await expect(service.searchKeyword('年假', 'kb-1', 10, scope, -0.1)).rejects.toThrowError(
      /minScore/,
    );
    expect(searchByKeyword).not.toHaveBeenCalled();
  });

  it('passes the ACL scope down to keyword search', async () => {
    const { service, searchByKeyword } = createService();
    const scope = {
      aclGroupIds: ['00000000-0000-4000-8000-000000000002'],
      maxClassification: 2,
    };

    await service.searchKeyword('年假', 'kb-1', 10, scope);

    expect(searchByKeyword).toHaveBeenCalledWith(expect.objectContaining({ scope }));
  });

  it('rejects an invalid ACL scope before keyword search', async () => {
    const { service, searchByKeyword } = createService();

    await expect(
      service.searchKeyword('年假', 'kb-1', 10, {
        aclGroupIds: ['not-a-uuid'],
        maxClassification: 2,
      }),
    ).rejects.toThrowError(/acl group/i);
    expect(searchByKeyword).not.toHaveBeenCalled();
  });

  it('embeds once and fuses vector and keyword results', async () => {
    const vector = [
      {
        chunkId: 'a',
        documentId: 'doc-a',
        documentTitle: 'A',
        content: 'a',
        parentId: null,
        chunkIndex: 0,
        similarity: 0.9,
      },
      {
        chunkId: 'b',
        documentId: 'doc-b',
        documentTitle: 'B',
        content: 'b',
        parentId: null,
        chunkIndex: 1,
        similarity: 0.8,
      },
    ];
    const keyword = [
      {
        chunkId: 'b',
        documentId: 'doc-b',
        documentTitle: 'B',
        content: 'b',
        parentId: null,
        chunkIndex: 1,
        score: 3,
      },
      {
        chunkId: 'c',
        documentId: 'doc-c',
        documentTitle: 'C',
        content: 'c',
        parentId: null,
        chunkIndex: 2,
        score: 2,
      },
    ];
    const scope = {
      aclGroupIds: ['00000000-0000-4000-8000-000000000003'],
      maxClassification: 1,
    };
    const { service, embed, searchByVector, searchByKeyword } = createService([1, 0, 0], {
      vector,
      keyword,
    });

    const fused = await service.hybridSearch('annual', 'kb-1', 5, scope);

    expect(embed).toHaveBeenCalledTimes(1);
    expect(searchByVector).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 50, minSimilarity: 0.15, scope }),
    );
    expect(searchByKeyword).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 50, minScore: 0.3, scope }),
    );
    expect(fused.map((result) => result.chunkId)).toEqual(['b', 'a', 'c']);
    expect(fused[0]).toMatchObject({
      chunkId: 'b',
      vectorSimilarity: 0.8,
      keywordScore: 3,
    });
    expect(fused[2]?.vectorSimilarity).toBeUndefined();
  });

  it('forwards tuning overrides for thresholds and candidate limit', async () => {
    const { service, searchByVector, searchByKeyword } = createService([1, 0, 0], {
      vector: [
        {
          chunkId: 'a',
          documentId: 'doc-a',
          documentTitle: 'A',
          content: 'a',
          parentId: null,
          chunkIndex: 0,
          similarity: 0.9,
        },
      ],
      keyword: [],
    });

    await service.hybridSearch('annual', 'kb-1', 5, scope, {
      candidateLimit: 20,
      vectorMinSimilarity: 0.2,
      keywordMinScore: 0.4,
    });

    expect(searchByVector).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 20, minSimilarity: 0.2 }),
    );
    expect(searchByKeyword).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 20, minScore: 0.4 }),
    );
  });

  it('rejects invalid hybrid tuning options', async () => {
    const { service } = createService();

    await expect(
      service.hybridSearch('annual', 'kb-1', 5, scope, { candidateLimit: 0 }),
    ).rejects.toThrowError(/candidateLimit/);
    await expect(
      service.hybridSearch('annual', 'kb-1', 5, scope, { vectorMinSimilarity: 1.5 }),
    ).rejects.toThrowError(/vectorMinSimilarity/);
    await expect(
      service.hybridSearch('annual', 'kb-1', 5, scope, { keywordMinScore: -1 }),
    ).rejects.toThrowError(/keywordMinScore/);
  });

  it('rejects an empty keyword query', async () => {
    const { service, searchByKeyword } = createService();

    await expect(service.searchKeyword('   ', 'kb-1', 10, scope)).rejects.toThrowError(
      /query is empty/,
    );
    expect(searchByKeyword).not.toHaveBeenCalled();
  });
});
