import { describe, expect, it, vi } from 'vitest';

import type {
  RerankDocumentResult,
  RerankProvider,
} from '../../infrastructure/model/rerank-provider.port';
import { CircuitOpenError } from '../../infrastructure/resilience/circuit-breaker';
import type { FusedSearchResult } from './fusion';
import { RERANK_MIN_SCORE, RERANK_TOP_N, RerankService } from './rerank.service';

function candidate(chunkId: string, rrfScore = 0.02): FusedSearchResult {
  return {
    chunkId,
    documentId: `doc-${chunkId}`,
    documentTitle: `title-${chunkId}`,
    content: `content-${chunkId}`,
    parentId: null,
    chunkIndex: 0,
    rrfScore,
  };
}

function providerWith(...responses: Array<RerankDocumentResult[] | Error>): {
  provider: RerankProvider;
  rerank: ReturnType<typeof vi.fn>;
} {
  const rerank = vi.fn();

  for (const response of responses) {
    if (response instanceof Error) {
      rerank.mockRejectedValueOnce(response);
    } else {
      rerank.mockResolvedValueOnce(response);
    }
  }

  return { provider: { rerank }, rerank };
}

describe('RerankService', () => {
  it('reorders by model score, attaches rerankScore and drops low scores', async () => {
    const { provider } = providerWith([
      { index: 0, score: 0.1 },
      { index: 1, score: 0.9 },
      { index: 2, score: 0.5 },
    ]);
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b'), candidate('c')]);

    expect(results.map((result) => result.chunkId)).toEqual(['b', 'c']);
    expect(results[0]?.rerankScore).toBe(0.9);
    expect(results[1]?.rerankScore).toBe(0.5);
  });

  it('includes a score exactly at the 0.2 threshold', async () => {
    const { provider } = providerWith([
      { index: 0, score: 0.2 },
      { index: 1, score: 0.19 },
    ]);
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b')]);

    expect(results.map((result) => result.chunkId)).toEqual(['a']);
    expect(results[0]?.rerankScore).toBe(0.2);
  });

  it('drops far-off candidates with a relative floor', async () => {
    const { provider } = providerWith([
      { index: 0, score: 0.9 },
      { index: 1, score: 0.5 },
      { index: 2, score: 0.3 },
    ]);
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b'), candidate('c')], {
      minScore: 0.2,
      relativeFloor: true,
    });

    expect(results.map((result) => result.chunkId)).toEqual(['a', 'b']);
  });

  it('does not empty a uniformly weak result set under a relative floor', async () => {
    const { provider } = providerWith([
      { index: 0, score: 0.25 },
      { index: 1, score: 0.22 },
    ]);
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b')], {
      minScore: 0.2,
      relativeFloor: true,
    });

    expect(results.map((result) => result.chunkId)).toEqual(['a', 'b']);
  });

  it('keeps only the single best candidate when every score is below the threshold', async () => {
    const { provider } = providerWith([
      { index: 0, score: 0.05 },
      { index: 1, score: 0.1 },
      { index: 2, score: 0.01 },
    ]);
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b'), candidate('c')]);

    expect(results).toHaveLength(1);
    expect(results[0]?.chunkId).toBe('b');
    expect(results[0]?.rerankScore).toBe(0.1);
    expect(RERANK_MIN_SCORE).toBe(0.2);
  });

  it('retries once and succeeds', async () => {
    const { provider, rerank } = providerWith(new Error('gateway down'), [
      { index: 0, score: 0.7 },
      { index: 1, score: 0.3 },
    ]);
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b')], {
      retryDelayMs: 0,
    });

    expect(rerank).toHaveBeenCalledTimes(2);
    expect(results.map((result) => result.chunkId)).toEqual(['a', 'b']);
  });

  it('falls back to the original order after two failures', async () => {
    const { provider, rerank } = providerWith(new Error('down'), new Error('still down'));
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b')], {
      retryDelayMs: 0,
    });

    expect(rerank).toHaveBeenCalledTimes(2);
    expect(results.map((result) => result.chunkId)).toEqual(['a', 'b']);
    expect(results[0]?.rerankScore).toBeUndefined();
  });

  it('falls back immediately when the circuit is open', async () => {
    const { provider, rerank } = providerWith(new CircuitOpenError(5_000));
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b')], {
      retryDelayMs: 0,
    });

    expect(rerank).toHaveBeenCalledTimes(1);
    expect(results.map((result) => result.chunkId)).toEqual(['a', 'b']);
    expect(results[0]?.rerankScore).toBeUndefined();
  });

  it('returns an empty list without calling the provider', async () => {
    const { provider, rerank } = providerWith([]);
    const service = new RerankService(provider);

    await expect(service.rerank('年假', [])).resolves.toEqual([]);
    expect(rerank).not.toHaveBeenCalled();
  });

  it('limits the number of returned candidates', async () => {
    const { provider } = providerWith([
      { index: 0, score: 0.9 },
      { index: 1, score: 0.8 },
      { index: 2, score: 0.7 },
    ]);
    const service = new RerankService(provider);

    const results = await service.rerank('年假', [candidate('a'), candidate('b'), candidate('c')], {
      topN: 2,
    });

    expect(results.map((result) => result.chunkId)).toEqual(['a', 'b']);
    expect(RERANK_TOP_N).toBe(10);
  });
});
