import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { MmrService } from './mmr.service';
import type { RerankedSearchResult } from './rerank.service';
import type { RetrievalRepository } from './retrieval.repository';

const config = { embeddingDim: 3 } as unknown as AppConfigService;

function candidate(chunkId: string, rrfScore: number, rerankScore: number): RerankedSearchResult {
  return {
    chunkId,
    documentId: `doc-${chunkId}`,
    documentTitle: `title-${chunkId}`,
    content: `content-${chunkId}`,
    parentId: null,
    chunkIndex: 0,
    rrfScore,
    rerankScore,
  };
}

function createService(embeddings: Map<string, number[]> | Error): {
  service: MmrService;
  findEmbeddings: ReturnType<typeof vi.fn>;
} {
  const findEmbeddings = vi.fn(() =>
    embeddings instanceof Error ? Promise.reject(embeddings) : Promise.resolve(embeddings),
  );
  const repository = { findEmbeddings } as unknown as RetrievalRepository;

  return { service: new MmrService(repository, config), findEmbeddings };
}

describe('MmrService', () => {
  it('loads embeddings for all candidates and applies MMR', async () => {
    const { service, findEmbeddings } = createService(
      new Map([
        ['a', [1, 0, 0]],
        ['b', [0, 1, 0]],
      ]),
    );

    const selected = await service.select([candidate('a', 0.02, 0.9), candidate('b', 0.01, 0.8)]);

    expect(findEmbeddings).toHaveBeenCalledWith(['a', 'b'], 3);
    expect(selected.map((result) => result.chunkId)).toEqual(['a', 'b']);
    expect(selected[0]?.compositeScore).toBeGreaterThan(selected[1]?.compositeScore ?? 0);
  });

  it('still returns composite order when embeddings cannot be loaded', async () => {
    const { service } = createService(new Error('db down'));

    const selected = await service.select([candidate('a', 0.02, 0.9), candidate('b', 0.01, 0.8)]);

    expect(selected.map((result) => result.chunkId)).toEqual(['a', 'b']);
  });

  it('returns an empty list without loading embeddings', async () => {
    const { service, findEmbeddings } = createService(new Map());

    await expect(service.select([])).resolves.toEqual([]);
    expect(findEmbeddings).not.toHaveBeenCalled();
  });

  it('honours a lambda override', async () => {
    const { service } = createService(
      new Map([
        ['a', [1, 0, 0]],
        ['b', [1, 0, 0]],
        ['c', [0, 1, 0]],
      ]),
    );

    // Pure relevance (λ=1) keeps the two near-duplicates ahead of c;
    // λ=0.5 lets c pass b on the diversity term.
    const byRelevance = await service.select(
      [candidate('a', 0.01, 0.95), candidate('b', 0.01, 0.94), candidate('c', 0.01, 0.9)],
      { topN: 3, lambda: 1 },
    );
    expect(byRelevance.map((result) => result.chunkId)).toEqual(['a', 'b', 'c']);

    const mixed = await service.select(
      [candidate('a', 0.01, 0.95), candidate('b', 0.01, 0.94), candidate('c', 0.01, 0.9)],
      { topN: 3, lambda: 0.5 },
    );
    expect(mixed.map((result) => result.chunkId)).toEqual(['a', 'c', 'b']);
  });
});
