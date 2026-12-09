import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../../infrastructure/model/embedding-provider.port';
import {
  EMBEDDING_INDEXER_REPOSITORY,
  type EmbeddingIndexerRepository,
  type EmbeddingRecord,
} from './embedding-indexer.repository';

export const EMBEDDING_BATCH_SIZE = 100;

export interface EmbeddingIndexResult {
  indexed: number;
  batches: number;
}

@Injectable()
export class EmbeddingIndexerService {
  constructor(
    @Inject(EMBEDDING_PROVIDER) private readonly embedder: EmbeddingProvider,
    @Inject(EMBEDDING_INDEXER_REPOSITORY) private readonly repository: EmbeddingIndexerRepository,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Embeds a document's child chunks in batches and upserts them into the
   * embeddings table. Parent chunks are skipped: they exist for context only.
   * A failed batch leaves earlier batches indexed; retries are idempotent via
   * the (chunk_id, dimension) upsert.
   */
  async indexDocument(documentId: string): Promise<EmbeddingIndexResult> {
    if (!documentId) {
      throw new Error('documentId is required');
    }

    const chunks = await this.repository.listChildChunks(documentId);
    if (chunks.length === 0) {
      throw new Error(`document ${documentId} has no child chunks to index`);
    }

    let indexed = 0;
    let batches = 0;

    for (let start = 0; start < chunks.length; start += EMBEDDING_BATCH_SIZE) {
      const batch = chunks.slice(start, start + EMBEDDING_BATCH_SIZE);
      batches += 1;

      const embeddings = await this.embedder.embedBatch(batch.map((chunk) => chunk.content));
      if (embeddings.length !== batch.length) {
        throw new Error(
          `embedding vector count mismatch: expected ${batch.length}, got ${embeddings.length}`,
        );
      }

      const rows: EmbeddingRecord[] = batch.map((chunk, index) => {
        const embedding = embeddings[index];
        if (!embedding) {
          throw new Error(`embedding missing for chunk ${chunk.id}`);
        }
        if (embedding.length !== this.config.embeddingDim) {
          throw new Error(
            `embedding dimension mismatch: expected ${this.config.embeddingDim}, got ${embedding.length}`,
          );
        }
        return {
          chunkId: chunk.id,
          kbId: chunk.kbId,
          dimension: this.config.embeddingDim,
          embedding,
          content: chunk.content,
          aclGroupIds: chunk.aclGroupIds,
          classification: chunk.classification,
        };
      });

      await this.repository.saveEmbeddings(rows);
      indexed += rows.length;
    }

    return { indexed, batches };
  }
}
