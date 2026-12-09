import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { RetrievalService } from './retrieval.service';

const config = { embeddingDim: 3 } as unknown as AppConfigService;

function createService(embedding: number[] = [1, 0, 0]) {
  const embed = vi.fn().mockResolvedValue(embedding);
  const indexEmbedding = vi.fn().mockResolvedValue(undefined);
  const searchByVector = vi.fn().mockResolvedValue([]);
  const searchByKeyword = vi.fn().mockResolvedValue([]);

  const service = new RetrievalService(
    { embed, embedBatch: vi.fn().mockResolvedValue([embedding]) },
    { indexEmbedding, searchByVector, searchByKeyword },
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

  it('clamps the search limit to ten', async () => {
    const { service, searchByVector } = createService();

    await service.search('annual', 'kb-1', 99);

    expect(searchByVector).toHaveBeenCalledWith({
      embedding: [1, 0, 0],
      dimension: 3,
      kbId: 'kb-1',
      limit: 10,
    });
  });

  it('rejects an empty query', async () => {
    const { service, embed } = createService();

    await expect(service.search('   ', 'kb-1')).rejects.toThrowError(/query is empty/);
    expect(embed).not.toHaveBeenCalled();
  });

  it('rejects an empty kbId', async () => {
    const { service, embed } = createService();

    await expect(service.search('annual', ' ')).rejects.toThrowError(/kbId/);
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

    await expect(service.search('annual', 'kb-1', 1.5)).rejects.toThrowError(/limit/);
  });

  it('delegates keyword search with a clamped limit', async () => {
    const { service, searchByKeyword } = createService();

    await service.searchKeyword(' 年假 ', 'kb-1', 99);

    expect(searchByKeyword).toHaveBeenCalledWith({
      query: '年假',
      kbId: 'kb-1',
      dimension: 3,
      limit: 10,
    });
  });

  it('rejects an empty keyword query', async () => {
    const { service, searchByKeyword } = createService();

    await expect(service.searchKeyword('   ', 'kb-1')).rejects.toThrowError(/query is empty/);
    expect(searchByKeyword).not.toHaveBeenCalled();
  });
});
