import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  IndexEmbeddingInput,
  RetrievalRepository,
  VectorSearchResult,
} from './retrieval.repository';

interface VectorRow {
  chunkId: string;
  content: string;
  similarity: number | string;
}

@Injectable()
export class PrismaRetrievalRepository implements RetrievalRepository {
  constructor(private readonly prisma: PrismaService) {}

  async indexEmbedding(input: IndexEmbeddingInput): Promise<void> {
    const vector = toVector(input.embedding);

    await this.prisma.$executeRaw`
      INSERT INTO embeddings (chunk_id, kb_id, dimension, embedding, content, acl_group_ids, classification)
      VALUES (
        ${input.chunkId}::uuid,
        ${input.kbId}::uuid,
        ${input.dimension},
        ${vector}::halfvec,
        ${input.content},
        ${input.aclGroupIds}::uuid[],
        ${input.classification}
      )
      ON CONFLICT (chunk_id, dimension)
      DO UPDATE SET
        embedding = EXCLUDED.embedding,
        content = EXCLUDED.content,
        acl_group_ids = EXCLUDED.acl_group_ids,
        classification = EXCLUDED.classification
    `;
  }

  async searchByVector(
    embedding: number[],
    dimension: number,
    limit: number,
  ): Promise<VectorSearchResult[]> {
    const vector = toVector(embedding);
    const halfvec = Prisma.raw(`halfvec(${dimension})`);

    const rows = await this.prisma.$queryRaw<VectorRow[]>`
      SELECT
        chunk_id AS "chunkId",
        content,
        1 - (embedding::${halfvec} <=> ${vector}::${halfvec}) AS similarity
      FROM embeddings
      WHERE dimension = ${dimension}
      ORDER BY embedding::${halfvec} <=> ${vector}::${halfvec}
      LIMIT ${limit}
    `;

    return rows.map((row) => ({
      chunkId: row.chunkId,
      content: row.content,
      similarity: Number(row.similarity),
    }));
  }
}

function toVector(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}
