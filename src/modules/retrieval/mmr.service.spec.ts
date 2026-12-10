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

function createService(
  embeddings: Map<string, number[]> | Error,
  headers: Map<string, string> | Error = new Map(),
): {
  service: MmrService;
  findEmbeddings: ReturnType<typeof vi.fn>;
  findDocumentHeaders: ReturnType<typeof vi.fn>;
} {
  const findEmbeddings = vi.fn(() =>
    embeddings instanceof Error ? Promise.reject(embeddings) : Promise.resolve(embeddings),
  );
  const findDocumentHeaders = vi.fn(() =>
    headers instanceof Error ? Promise.reject(headers) : Promise.resolve(headers),
  );
  const repository = { findEmbeddings, findDocumentHeaders } as unknown as RetrievalRepository;

  return { service: new MmrService(repository, config), findEmbeddings, findDocumentHeaders };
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

  it('keeps only the best chunk per document before MMR', async () => {
    const sameDocA = { ...candidate('a1', 0.01, 0.95), documentId: 'doc-shared' };
    const sameDocB = { ...candidate('a2', 0.01, 0.9), documentId: 'doc-shared' };
    const { service } = createService(
      new Map([
        ['a1', [1, 0, 0]],
        ['a2', [1, 0, 0]],
        ['b', [0, 1, 0]],
      ]),
    );

    const selected = await service.select([sameDocA, sameDocB, candidate('b', 0.01, 0.8)], {
      topN: 3,
    });

    expect(selected.map((result) => result.chunkId)).toEqual(['a1', 'b']);
  });

  it('prefers a current document over a near-equal archived one', async () => {
    const archived = { ...candidate('archived', 0.02, 0.9), documentId: 'doc-archived' };
    const current = { ...candidate('current', 0.02, 0.9), documentId: 'doc-current' };
    const { service, findDocumentHeaders } = createService(
      new Map([
        ['archived', [1, 0, 0]],
        ['current', [1, 0, 0]],
      ]),
      new Map([
        ['doc-archived', '| 文档状态 | 已废止 |'],
        ['doc-current', '| 文档状态 | 现行有效 |'],
      ]),
    );

    const selected = await service.select([archived, current], { topN: 2, lambda: 1 });

    expect(findDocumentHeaders).toHaveBeenCalledWith(['doc-archived', 'doc-current']);
    expect(selected.map((result) => result.chunkId)).toEqual(['current', 'archived']);
  });

  it('falls back to relevance when document status cannot be loaded', async () => {
    const { service, findDocumentHeaders } = createService(
      new Map([
        ['a', [1, 0, 0]],
        ['b', [0, 1, 0]],
      ]),
      new Error('db down'),
    );

    const selected = await service.select([candidate('a', 0.02, 0.9), candidate('b', 0.01, 0.8)], {
      topN: 2,
      lambda: 1,
    });

    expect(findDocumentHeaders).toHaveBeenCalledWith(['doc-a', 'doc-b']);
    expect(selected.map((result) => result.chunkId)).toEqual(['a', 'b']);
  });
});
