import { Inject, Injectable, Logger } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { MMR_LAMBDA, MMR_TOP_N, mmrSelect, rankByComposite, type RankedCandidate } from './mmr';
import type { RerankedSearchResult } from './rerank.service';
import { RETRIEVAL_REPOSITORY, type RetrievalRepository } from './retrieval.repository';

export interface MmrServiceOptions {
  topN?: number;
  /** Diversity weight override for tuning experiments (T-032). */
  lambda?: number;
}

/**
 * Applies composite scoring and MMR to reranked candidates. If candidate
 * embeddings cannot be loaded, it degrades to composite order rather than
 * failing the answer.
 */
@Injectable()
export class MmrService {
  private readonly logger = new Logger(MmrService.name);

  constructor(
    @Inject(RETRIEVAL_REPOSITORY) private readonly repository: RetrievalRepository,
    private readonly config: AppConfigService,
  ) {}

  async select(
    candidates: readonly RerankedSearchResult[],
    options: MmrServiceOptions = {},
  ): Promise<RankedCandidate[]> {
    if (candidates.length === 0) {
      return [];
    }

    const ranked = rankByComposite(candidates);
    let embeddings = new Map<string, number[]>();

    try {
      embeddings = await this.repository.findEmbeddings(
        ranked.map((candidate) => candidate.chunkId),
        this.config.embeddingDim,
      );
    } catch (error) {
      this.logger.warn(
        `Failed to load embeddings for MMR, using composite order: ${errorMessage(error)}`,
      );
    }

    return mmrSelect(ranked, embeddings, {
      topN: options.topN ?? MMR_TOP_N,
      lambda: options.lambda ?? MMR_LAMBDA,
    });
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
