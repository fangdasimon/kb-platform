import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../../infrastructure/model/embedding-provider.port';
import {
  type KeywordSearchResult,
  RETRIEVAL_REPOSITORY,
  type RetrievalRepository,
  type VectorSearchResult,
} from './retrieval.repository';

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

  async searchKeyword(query: string, kbId: string, limit = 3): Promise<KeywordSearchResult[]> {
    if (query.trim().length === 0) {
      throw new Error('query is empty');
    }
    if (kbId.trim().length === 0) {
      throw new Error('kbId is required');
    }
    if (!Number.isInteger(limit)) {
      throw new Error('limit must be an integer');
    }

    const safeLimit = Math.min(Math.max(limit, 1), 10);
    return this.repository.searchByKeyword({
      query: query.trim(),
      kbId,
      dimension: this.config.embeddingDim,
      limit: safeLimit,
    });
  }

  async search(query: string, kbId: string, limit = 3): Promise<VectorSearchResult[]> {
    if (query.trim().length === 0) {
      throw new Error('query is empty');
    }
    if (kbId.trim().length === 0) {
      throw new Error('kbId is required');
    }
    if (!Number.isInteger(limit)) {
      throw new Error('limit must be an integer');
    }

    const safeLimit = Math.min(Math.max(limit, 1), 10);
    const embedding = await this.embedder.embed(query);
    this.assertDimension(embedding);

    return this.repository.searchByVector({
      embedding,
      dimension: this.config.embeddingDim,
      kbId,
      limit: safeLimit,
    });
  }

  private assertDimension(embedding: number[]): void {
    if (embedding.length !== this.config.embeddingDim) {
      throw new Error('embedding dimension mismatch');
    }
  }
}
