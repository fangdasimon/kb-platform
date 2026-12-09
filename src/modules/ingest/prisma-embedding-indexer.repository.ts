import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  EmbeddableChunk,
  EmbeddingIndexerRepository,
  EmbeddingRecord,
} from './embedding-indexer.repository';

@Injectable()
export class PrismaEmbeddingIndexerRepository implements EmbeddingIndexerRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listChildChunks(documentId: string): Promise<EmbeddableChunk[]> {
    return this.prisma.chunk.findMany({
      where: { docId: documentId, parentId: { not: null } },
      orderBy: { chunkIndex: 'asc' },
      select: {
        id: true,
        kbId: true,
        content: true,
        aclGroupIds: true,
        classification: true,
      },
    });
  }

  async saveEmbeddings(rows: EmbeddingRecord[]): Promise<void> {
    if (rows.length === 0) {
      return;
    }

    const values = rows.map(
      (row) => Prisma.sql`(
        ${row.chunkId}::uuid,
        ${row.kbId}::uuid,
        ${row.dimension},
        ${toVector(row.embedding)}::halfvec,
        ${row.content},
        ${row.aclGroupIds}::uuid[],
        ${row.classification}
      )`,
    );

    await this.prisma.$executeRaw`
      INSERT INTO embeddings (chunk_id, kb_id, dimension, embedding, content, acl_group_ids, classification)
      VALUES ${Prisma.join(values)}
      ON CONFLICT (chunk_id, dimension)
      DO UPDATE SET
        embedding = EXCLUDED.embedding,
        content = EXCLUDED.content,
        acl_group_ids = EXCLUDED.acl_group_ids,
        classification = EXCLUDED.classification
    `;
  }
}

function toVector(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}
