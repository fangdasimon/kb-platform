import { Inject, Injectable, Logger } from '@nestjs/common';

import { buildContexts, type ContextSource } from './context';
import type { RankedCandidate } from './mmr';
import {
  RETRIEVAL_REPOSITORY,
  type RetrievalRepository,
  type RetrievalScope,
} from './retrieval.repository';

export interface ContextServiceOptions {
  /** Disables the parent-section lookup for tuning experiments (T-032). */
  parentLookup?: boolean;
}

/**
 * Expands selected chunks into parent-aware answer context. Chunk loading
 * failures degrade to the hit content instead of failing the answer.
 */
@Injectable()
export class ContextService {
  private readonly logger = new Logger(ContextService.name);

  constructor(@Inject(RETRIEVAL_REPOSITORY) private readonly repository: RetrievalRepository) {}

  async expand(
    candidates: readonly RankedCandidate[],
    scope: RetrievalScope,
    options: ContextServiceOptions = {},
  ): Promise<ContextSource[]> {
    if (candidates.length === 0) {
      return [];
    }

    const contextCandidates = candidates.map((candidate) => ({
      chunkId: candidate.chunkId,
      documentId: candidate.documentId,
      documentTitle: candidate.documentTitle,
      content: candidate.content,
      parentId: candidate.parentId,
      chunkIndex: candidate.chunkIndex,
      similarity: candidate.rerankScore ?? candidate.rrfScore,
    }));

    try {
      const documentIds = [...new Set(candidates.map((candidate) => candidate.documentId))];
      const chunks =
        options.parentLookup === false
          ? []
          : await this.repository.findDocumentChunks(documentIds, scope);
      return buildContexts(contextCandidates, chunks);
    } catch (error) {
      this.logger.warn(`Failed to load parent chunks, using hit content: ${errorMessage(error)}`);
      return buildContexts(contextCandidates, []);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
