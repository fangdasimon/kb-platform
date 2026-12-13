import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../../infrastructure/model/embedding-provider.port';
import { type FusedSearchResult, fuseResults } from './fusion';
import {
  type DeniedDocumentMatch,
  type KeywordSearchResult,
  RETRIEVAL_REPOSITORY,
  type RetrievalRepository,
  type RetrievalScope,
  type VectorSearchResult,
} from './retrieval.repository';

export const VECTOR_MIN_SIMILARITY = 0.15;
export const KEYWORD_MIN_SCORE = 0.3;
const MAX_LIMIT = 50;
const HYBRID_CANDIDATE_LIMIT = 50;

export interface HybridSearchOptions {
  candidateLimit?: number;
  vectorMinSimilarity?: number;
  keywordMinScore?: number;
}
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IndexChunkInput {
  chunkId: string;
  kbId: string;
  content: string;
  aclGroupIds: string[];
  classification: number;
}

@Injectable()
export class RetrievalService {
  constructor(
    @Inject(EMBEDDING_PROVIDER) private readonly embedder: EmbeddingProvider,
    @Inject(RETRIEVAL_REPOSITORY) private readonly repository: RetrievalRepository,
    private readonly config: AppConfigService,
  ) {}

  async indexChunk(input: IndexChunkInput): Promise<void> {
    if (!input.chunkId || !input.kbId) {
      throw new Error('chunkId and kbId are required');
    }
    if (input.content.trim().length === 0) {
      throw new Error('chunk content is empty');
    }
    if (
      !Number.isInteger(input.classification) ||
      input.classification < 0 ||
      input.classification > 2
    ) {
      throw new Error('classification must be an integer between 0 and 2');
    }

    const embedding = await this.embedder.embed(input.content);
    this.assertDimension(embedding);

    await this.repository.indexEmbedding({
      ...input,
      embedding,
      dimension: this.config.embeddingDim,
    });
  }

  /**
   * `minScore` defaults to the SPEC baseline and is overridable for tuning.
   */
  async searchKeyword(
    query: string,
    kbId: string,
    limit: number,
    scope: RetrievalScope,
    minScore = KEYWORD_MIN_SCORE,
  ): Promise<KeywordSearchResult[]> {
    assertSearchInput(query, kbId, limit);
    if (!Number.isFinite(minScore) || minScore < 0) {
      throw new Error('minScore must be a non-negative number');
    }
    assertScope(scope);

    const safeLimit = clampLimit(limit);
    return this.repository.searchByKeyword({
      query: query.trim(),
      kbId,
      dimension: this.config.embeddingDim,
      limit: safeLimit,
      minScore,
      scope,
    });
  }

  /** ACL scope is mandatory: there is no unscoped production search path. */
  async search(
    query: string,
    kbId: string,
    limit: number,
    scope: RetrievalScope,
  ): Promise<VectorSearchResult[]> {
    assertSearchInput(query, kbId, limit);
    assertScope(scope);

    const safeLimit = clampLimit(limit);
    const embedding = await this.embedder.embed(query);
    this.assertDimension(embedding);

    return this.repository.searchByVector({
      embedding,
      dimension: this.config.embeddingDim,
      kbId,
      limit: safeLimit,
      minSimilarity: VECTOR_MIN_SIMILARITY,
      scope,
    });
  }

  /**
   * Metadata-only probe used to explain a denial when the scoped recall is
   * empty (SPEC §3.7). It never returns content and never feeds generation.
   */
  async probeDeniedDocuments(
    query: string,
    kbId: string,
    scope: RetrievalScope,
    limit = 3,
  ): Promise<DeniedDocumentMatch[]> {
    assertSearchInput(query, kbId, limit);
    assertScope(scope);
    const safeLimit = clampLimit(limit);
    const embedding = await this.embedder.embed(query);
    this.assertDimension(embedding);

    return this.repository.probeDeniedDocuments({
      query: query.trim(),
      embedding,
      dimension: this.config.embeddingDim,
      kbId,
      limit: safeLimit,
      minSimilarity: VECTOR_MIN_SIMILARITY,
      minScore: KEYWORD_MIN_SCORE,
      scope,
    });
  }

  /**
   * Runs vector and BM25 recall in parallel over the same scope, then fuses the
   * two ranked lists with RRF. The query embedding is computed once for both
   * recall paths; later rerank/MMR steps operate on text and stored vectors.
   * `options` overrides the SPEC thresholds for tuning experiments (T-032);
   * callers that omit it get the baseline values.
   */
  async hybridSearch(
    query: string,
    kbId: string,
    limit: number,
    scope: RetrievalScope,
    options: HybridSearchOptions = {},
  ): Promise<FusedSearchResult[]> {
    assertSearchInput(query, kbId, limit);
    assertScope(scope);

    const candidateLimit = options.candidateLimit ?? HYBRID_CANDIDATE_LIMIT;
    const minSimilarity = options.vectorMinSimilarity ?? VECTOR_MIN_SIMILARITY;
    const minScore = options.keywordMinScore ?? KEYWORD_MIN_SCORE;
    if (!Number.isInteger(candidateLimit) || candidateLimit < 1 || candidateLimit > MAX_LIMIT) {
      throw new Error(`candidateLimit must be an integer between 1 and ${MAX_LIMIT}`);
    }
    if (!Number.isFinite(minSimilarity) || minSimilarity < 0 || minSimilarity > 1) {
      throw new Error('vectorMinSimilarity must be between 0 and 1');
    }
    if (!Number.isFinite(minScore) || minScore < 0) {
      throw new Error('keywordMinScore must be a non-negative number');
    }

    const safeLimit = clampLimit(limit);
    const embedding = await this.embedder.embed(query);
    this.assertDimension(embedding);

    const [vectorResults, keywordResults] = await Promise.all([
      this.repository.searchByVector({
        embedding,
        dimension: this.config.embeddingDim,
        kbId,
        limit: candidateLimit,
        minSimilarity,
        scope,
      }),
      this.repository.searchByKeyword({
        query: query.trim(),
        kbId,
        dimension: this.config.embeddingDim,
        limit: candidateLimit,
        minScore,
        scope,
      }),
    ]);

    return fuseResults(vectorResults, keywordResults).slice(0, safeLimit);
  }

  private assertDimension(embedding: number[]): void {
    if (embedding.length !== this.config.embeddingDim) {
      throw new Error('embedding dimension mismatch');
    }
  }
}

function assertSearchInput(query: string, kbId: string, limit: number): void {
  if (query.trim().length === 0) {
    throw new Error('query is empty');
  }
  if (kbId.trim().length === 0) {
    throw new Error('kbId is required');
  }
  if (!Number.isInteger(limit)) {
    throw new Error('limit must be an integer');
  }
}

function clampLimit(limit: number): number {
  return Math.min(Math.max(limit, 1), MAX_LIMIT);
}

function assertScope(scope: RetrievalScope): void {
  if (
    !Number.isInteger(scope.maxClassification) ||
    scope.maxClassification < 0 ||
    scope.maxClassification > 2
  ) {
    throw new Error('scope maxClassification must be an integer between 0 and 2');
  }
  if (!Array.isArray(scope.aclGroupIds)) {
    throw new Error('scope aclGroupIds must be an array');
  }
  for (const groupId of scope.aclGroupIds) {
    if (!UUID_PATTERN.test(groupId)) {
      throw new Error('scope contains an invalid acl group id');
    }
  }
}
