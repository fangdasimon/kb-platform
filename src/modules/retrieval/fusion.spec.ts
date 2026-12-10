import { describe, expect, it } from 'vitest';

import { fuseResults, RRF_K, RRF_KEYWORD_WEIGHT, RRF_VECTOR_WEIGHT } from './fusion';
import type { KeywordSearchResult, VectorSearchResult } from './retrieval.repository';

function vectorResult(chunkId: string, similarity = 0.9): VectorSearchResult {
  return {
    chunkId,
    documentId: `doc-${chunkId}`,
    documentTitle: `title-${chunkId}`,
    content: `content-${chunkId}`,
    parentId: null,
    chunkIndex: 0,
    similarity,
  };
}

function keywordResult(chunkId: string, score = 2): KeywordSearchResult {
  return {
    chunkId,
    documentId: `doc-${chunkId}`,
    documentTitle: `title-${chunkId}`,
    content: `content-${chunkId}`,
    parentId: null,
    chunkIndex: 0,
    score,
  };
}

describe('fuseResults', () => {
  it('locks the SPEC §7.4 baseline parameters', () => {
    expect(RRF_K).toBe(60);
    expect(RRF_VECTOR_WEIGHT).toBe(0.7);
    expect(RRF_KEYWORD_WEIGHT).toBe(0.3);
  });

  it('ranks a chunk that is high in both lists first', () => {
    const fused = fuseResults(
      [vectorResult('a'), vectorResult('b'), vectorResult('c')],
      [keywordResult('b'), keywordResult('d')],
    );

    expect(fused[0]?.chunkId).toBe('b');
    expect(fused[0]?.vectorSimilarity).toBe(0.9);
    expect(fused[0]?.keywordScore).toBe(2);
    expect(fused[0]?.rrfScore).toBeCloseTo(
      RRF_VECTOR_WEIGHT / (RRF_K + 2) + RRF_KEYWORD_WEIGHT / (RRF_K + 1),
      10,
    );
  });

  it('keeps results that only one path returned', () => {
    const fused = fuseResults([vectorResult('vector-only')], [keywordResult('keyword-only')]);

    expect(fused.map((result) => result.chunkId)).toEqual(['vector-only', 'keyword-only']);
    expect(fused[0]?.keywordScore).toBeUndefined();
    expect(fused[1]?.vectorSimilarity).toBeUndefined();
  });

  it('deduplicates by chunk id and merges both scores', () => {
    const fused = fuseResults([vectorResult('same')], [keywordResult('same')]);

    expect(fused).toHaveLength(1);
    expect(fused[0]).toMatchObject({
      chunkId: 'same',
      vectorSimilarity: 0.9,
      keywordScore: 2,
    });
  });

  it('honours custom weights and k', () => {
    const vectorFirst = fuseResults([vectorResult('a'), vectorResult('b')], [keywordResult('b')]);
    expect(vectorFirst[0]?.chunkId).toBe('b');

    const keywordOnly = fuseResults([vectorResult('a'), vectorResult('b')], [keywordResult('b')], {
      vectorWeight: 0,
      keywordWeight: 1,
      k: 1,
    });
    expect(keywordOnly[0]?.chunkId).toBe('b');
    expect(keywordOnly.find((result) => result.chunkId === 'a')?.rrfScore).toBe(0);
  });

  it('breaks score ties deterministically by chunk id', () => {
    const fused = fuseResults([vectorResult('b')], [keywordResult('a')], {
      vectorWeight: 1,
      keywordWeight: 1,
    });

    expect(fused.map((result) => result.chunkId)).toEqual(['a', 'b']);
  });

  it('returns an empty list when both paths are empty', () => {
    expect(fuseResults([], [])).toEqual([]);
  });

  it('rejects invalid k or weights', () => {
    expect(() => fuseResults([], [], { k: 0 })).toThrowError(/k/);
    expect(() => fuseResults([], [], { vectorWeight: -1 })).toThrowError(/weight/);
    expect(() => fuseResults([], [], { keywordWeight: Number.NaN })).toThrowError(/weight/);
  });
});
