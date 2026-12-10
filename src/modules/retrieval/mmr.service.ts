import { Inject, Injectable, Logger } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { documentAuthority } from './document-authority';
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

    const authority = await this.loadDocumentAuthority(candidates);
    const ranked = dedupeByDocument(
      rankByComposite(candidates, (candidate) => authority.get(candidate.documentId) ?? 1),
    );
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

  private async loadDocumentAuthority(
    candidates: readonly RerankedSearchResult[],
  ): Promise<Map<string, number>> {
    const documentIds = [...new Set(candidates.map((candidate) => candidate.documentId))];

    try {
      const headers = await this.repository.findDocumentHeaders(documentIds);
      return new Map(
        [...headers].map(([documentId, header]) => [documentId, documentAuthority(header)]),
      );
    } catch (error) {
      this.logger.warn(
        `Failed to load document status, using relevance only: ${errorMessage(error)}`,
      );
      return new Map();
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Keeps the best-ranked chunk per document. Multiple chunks from one document
 * crowd out other documents in a small context window; parent expansion later
 * restores the surrounding section, so document-level diversity is preferred.
 */
function dedupeByDocument(candidates: readonly RankedCandidate[]): RankedCandidate[] {
  const seenDocuments = new Set<string>();
  const unique: RankedCandidate[] = [];

  for (const candidate of candidates) {
    if (seenDocuments.has(candidate.documentId)) {
      continue;
    }
    seenDocuments.add(candidate.documentId);
    unique.push(candidate);
  }

  return unique;
}
