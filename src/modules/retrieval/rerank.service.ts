import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  RERANK_PROVIDER,
  type RerankDocumentResult,
  type RerankProvider,
} from '../../infrastructure/model/rerank-provider.port';
import type { FusedSearchResult } from './fusion';

export const RERANK_TOP_N = 10;
export const RERANK_MIN_SCORE = 0.2;
export const RERANK_MAX_ATTEMPTS = 2;
const RERANK_RETRY_DELAY_MS = 200;

export interface RerankedSearchResult extends FusedSearchResult {
  rerankScore?: number;
}

export interface RerankOptions {
  topN?: number;
  minScore?: number;
  /** Test hook; production uses the module default. */
  retryDelayMs?: number;
}

/**
 * Model-based rerank with a bounded fallback. A gateway failure never fails the
 * answer: it retries once and then returns the RRF order. When every score is
 * below the threshold, the single best candidate is kept so Q&A can still
 * attempt an answer instead of returning "no result" for a weak match.
 */
@Injectable()
export class RerankService {
  private readonly logger = new Logger(RerankService.name);

  constructor(@Inject(RERANK_PROVIDER) private readonly provider: RerankProvider) {}

  async rerank(
    query: string,
    candidates: readonly FusedSearchResult[],
    options: RerankOptions = {},
  ): Promise<RerankedSearchResult[]> {
    if (candidates.length === 0) {
      return [];
    }

    const topN = options.topN ?? RERANK_TOP_N;
    const minScore = options.minScore ?? RERANK_MIN_SCORE;
    const retryDelayMs = options.retryDelayMs ?? RERANK_RETRY_DELAY_MS;
    let lastError: unknown;

    for (let attempt = 1; attempt <= RERANK_MAX_ATTEMPTS; attempt += 1) {
      try {
        const scores = await this.provider.rerank(
          query,
          candidates.map((candidate) => candidate.content),
          candidates.length,
        );
        return this.applyScores(candidates, scores, topN, minScore);
      } catch (error) {
        lastError = error;
        if (attempt < RERANK_MAX_ATTEMPTS) {
          await delay(retryDelayMs);
        }
      }
    }

    this.logger.warn(`Rerank failed, falling back to RRF order: ${errorMessage(lastError)}`);
    return candidates.slice(0, topN).map((candidate) => ({ ...candidate }));
  }

  private applyScores(
    candidates: readonly FusedSearchResult[],
    scores: readonly RerankDocumentResult[],
    topN: number,
    minScore: number,
  ): RerankedSearchResult[] {
    const scoreByIndex = new Map(scores.map((result) => [result.index, result.score]));

    const ranked = candidates
      .map((candidate, index) => ({
        ...candidate,
        rerankScore: scoreByIndex.get(index) ?? 0,
      }))
      .sort(
        (left, right) => right.rerankScore - left.rerankScore || right.rrfScore - left.rrfScore,
      );

    const aboveThreshold = ranked.filter((candidate) => candidate.rerankScore >= minScore);
    const selected = aboveThreshold.length > 0 ? aboveThreshold : ranked.slice(0, 1);

    return selected.slice(0, topN);
  }
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
