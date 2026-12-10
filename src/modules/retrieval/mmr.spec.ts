import { describe, expect, it } from 'vitest';

import {
  COMPOSITE_MODEL_WEIGHT,
  COMPOSITE_RETRIEVAL_WEIGHT,
  COMPOSITE_SOURCE_WEIGHT,
  compositeScore,
  cosineSimilarity,
  MMR_LAMBDA,
  mmrSelect,
  rankByComposite,
  type RankedCandidate,
} from './mmr';
import type { RerankedSearchResult } from './rerank.service';

function ranked(chunkId: string, score: number): RankedCandidate {
  return {
    chunkId,
    documentId: `doc-${chunkId}`,
    documentTitle: `title-${chunkId}`,
    content: `content-${chunkId}`,
    parentId: null,
    chunkIndex: 0,
    rrfScore: score,
    compositeScore: score,
  };
}

function reranked(chunkId: string, rrfScore: number, rerankScore?: number): RerankedSearchResult {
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

describe('compositeScore', () => {
  it('locks the SPEC §7.4 weights and lambda', () => {
    expect(COMPOSITE_MODEL_WEIGHT).toBe(0.6);
    expect(COMPOSITE_RETRIEVAL_WEIGHT).toBe(0.3);
    expect(COMPOSITE_SOURCE_WEIGHT).toBe(0.1);
    expect(MMR_LAMBDA).toBe(0.7);
  });

  it('combines model, normalised retrieval and source scores', () => {
    const score = compositeScore({
      rerankScore: 0.8,
      rrfScore: 0.5,
      maxRrfScore: 1,
      sourceScore: 1,
    });

    expect(score).toBeCloseTo(0.6 * 0.8 + 0.3 * 0.5 + 0.1, 10);
  });

  it('treats a missing rerank score as zero model contribution', () => {
    const score = compositeScore({ rrfScore: 0.25, maxRrfScore: 0.5, sourceScore: 1 });

    expect(score).toBeCloseTo(0.3 * 0.5 + 0.1, 10);
  });

  it('ranks by composite score and normalises retrieval against the best candidate', () => {
    const rankedResults = rankByComposite([
      reranked('a', 0.01, 0.9),
      reranked('b', 0.02, 0.1),
      reranked('c', 0.015, 0.5),
    ]);

    expect(rankedResults.map((result) => result.chunkId)).toEqual(['a', 'c', 'b']);
    expect(rankedResults[0]?.compositeScore).toBeCloseTo(0.6 * 0.9 + 0.3 * 0.5 + 0.1, 10);
  });
});

describe('cosineSimilarity', () => {
  it('handles identical, orthogonal and opposite vectors', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 10);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 10);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 10);
  });

  it('returns zero for missing or zero vectors', () => {
    expect(cosineSimilarity(undefined, [1, 0])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });
});

describe('mmrSelect', () => {
  const duplicates = Array.from({ length: 7 }, (_, index) => `dup-${index}`);
  const embeddings = new Map<string, number[]>([
    ...duplicates.map((id): [string, number[]] => [id, [1, 0, 0]]),
    ['distinct-1', [0, 1, 0]],
    ['distinct-2', [0, 0, 1]],
    ['distinct-3', [0.577, 0.577, 0.577]],
  ]);
  const candidates = [
    ...duplicates.map((id) => ranked(id, 0.9)),
    ranked('distinct-1', 0.85),
    ranked('distinct-2', 0.8),
    ranked('distinct-3', 0.75),
  ];

  it('suppresses near-duplicates when selecting a smaller context', () => {
    const selected = mmrSelect(candidates, embeddings, { topN: 5 });

    expect(selected).toHaveLength(5);
    expect(selected.filter((result) => result.chunkId.startsWith('dup-'))).toHaveLength(2);
    expect(selected.map((result) => result.chunkId)).toEqual(
      expect.arrayContaining(['distinct-1', 'distinct-2', 'distinct-3']),
    );
    expect(selected[0]?.chunkId).toBe('dup-0');
  });

  it('degenerates to pure relevance order when lambda is 1', () => {
    const selected = mmrSelect(candidates, embeddings, { topN: 5, lambda: 1 });

    expect(selected.every((result) => result.chunkId.startsWith('dup-'))).toBe(true);
  });

  it('treats anti-correlated candidates as diverse', () => {
    const embeddings = new Map<string, number[]>([
      ['a', [1, 0]],
      ['b', [0, 1]],
      ['c', [-1, 0]],
    ]);

    const selected = mmrSelect(
      [ranked('a', 0.9), ranked('b', 0.8), ranked('c', 0.79)],
      embeddings,
      {
        topN: 3,
      },
    );

    expect(selected.map((result) => result.chunkId)).toEqual(['a', 'c', 'b']);
  });

  it('keeps composite order when embeddings are unavailable', () => {
    const selected = mmrSelect(candidates, new Map(), { topN: 3 });

    expect(selected.map((result) => result.chunkId)).toEqual(['dup-0', 'dup-1', 'dup-2']);
  });

  it('validates lambda and topN', () => {
    expect(() => mmrSelect(candidates, embeddings, { lambda: -0.1 })).toThrowError(/lambda/);
    expect(() => mmrSelect(candidates, embeddings, { lambda: 1.1 })).toThrowError(/lambda/);
    expect(() => mmrSelect(candidates, embeddings, { topN: 0 })).toThrowError(/topN/);
  });

  it('breaks ties by chunk id', () => {
    const selected = mmrSelect([ranked('b', 0.5), ranked('a', 0.5)], new Map(), { topN: 2 });

    expect(selected.map((result) => result.chunkId)).toEqual(['a', 'b']);
  });
});
