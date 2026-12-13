import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import { fromVectorLiteral, toVectorLiteral } from '../../infrastructure/db/vector';
import type {
  ContextChunkRow,
  DeniedDocumentMatch,
  DeniedProbeInput,
  IndexEmbeddingInput,
  KeywordSearchInput,
  KeywordSearchResult,
  RetrievalRepository,
  RetrievalScope,
  VectorSearchInput,
  VectorSearchResult,
} from './retrieval.repository';

interface KeywordRow {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  parentId: string | null;
  chunkIndex: number;
  score: number | string;
}

interface VectorRow {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  parentId: string | null;
  chunkIndex: number;
  similarity: number | string;
}

interface EmbeddingRow {
  chunkId: string;
  embedding: string;
}

@Injectable()
export class PrismaRetrievalRepository implements RetrievalRepository {
  constructor(private readonly prisma: PrismaService) {}

  async indexEmbedding(input: IndexEmbeddingInput): Promise<void> {
    const vector = toVectorLiteral(input.embedding);

    // pgvector accepts a text literal for halfvec; the dimension is stored
    // separately so one table can hold future embedding models.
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

  async searchByKeyword(input: KeywordSearchInput): Promise<KeywordSearchResult[]> {
    const aclFilter = buildAclFilter(input.scope);

    const rows = await this.prisma.$queryRaw<KeywordRow[]>`
      SELECT
        ranked."chunkId",
        ranked."documentId",
        ranked."documentTitle",
        ranked.content,
        ranked."parentId",
        ranked."chunkIndex",
        ranked.score
      FROM (
        SELECT
          e.chunk_id AS "chunkId",
          c.doc_id AS "documentId",
          d.title AS "documentTitle",
          e.content,
          c.parent_id AS "parentId",
          c.chunk_index AS "chunkIndex",
          paradedb.score(e.id) AS score
        FROM embeddings e
        JOIN chunks c ON c.id = e.chunk_id
        JOIN documents d ON d.id = c.doc_id
        WHERE e.kb_id = ${input.kbId}::uuid
          AND e.dimension = ${input.dimension}
          AND e.id @@@ paradedb.match('content', ${input.query})
          ${aclFilter}
        ORDER BY score DESC
        LIMIT ${input.limit}
      ) AS ranked
      WHERE ranked.score >= ${input.minScore}
      ORDER BY ranked.score DESC
    `;

    return rows.map((row) => ({
      chunkId: row.chunkId,
      documentId: row.documentId,
      documentTitle: row.documentTitle,
      content: row.content,
      parentId: row.parentId,
      chunkIndex: row.chunkIndex,
      score: Number(row.score),
    }));
  }

  async searchByVector(input: VectorSearchInput): Promise<VectorSearchResult[]> {
    if (!Number.isInteger(input.dimension) || input.dimension <= 0) {
      throw new Error('dimension must be a positive integer');
    }

    const vector = toVectorLiteral(input.embedding);
    // Prisma.raw is safe here only because the service/config guarantees a
    // positive integer; the expression must match idx_embeddings_embedding_hnsw_1024.
    const halfvec = Prisma.raw(`halfvec(${input.dimension})`);
    const aclFilter = buildAclFilter(input.scope);

    const rows = await this.prisma.$queryRaw<VectorRow[]>`
      SELECT
        ranked."chunkId",
        ranked."documentId",
        ranked."documentTitle",
        ranked.content,
        ranked."parentId",
        ranked."chunkIndex",
        ranked.similarity
      FROM (
        SELECT
          e.chunk_id AS "chunkId",
          c.doc_id AS "documentId",
          d.title AS "documentTitle",
          e.content,
          c.parent_id AS "parentId",
          c.chunk_index AS "chunkIndex",
          1 - (e.embedding::${halfvec} <=> ${vector}::${halfvec}) AS similarity
        FROM embeddings e
        JOIN chunks c ON c.id = e.chunk_id
        JOIN documents d ON d.id = c.doc_id
        WHERE e.dimension = ${input.dimension}
          AND e.kb_id = ${input.kbId}::uuid
          ${aclFilter}
        ORDER BY e.embedding::${halfvec} <=> ${vector}::${halfvec}
        LIMIT ${input.limit}
      ) AS ranked
      WHERE ranked.similarity >= ${input.minSimilarity}
      ORDER BY ranked.similarity DESC
    `;

    return rows.map((row) => ({
      chunkId: row.chunkId,
      documentId: row.documentId,
      documentTitle: row.documentTitle,
      content: row.content,
      parentId: row.parentId,
      chunkIndex: row.chunkIndex,
      similarity: Number(row.similarity),
    }));
  }

  async probeDeniedDocuments(input: DeniedProbeInput): Promise<DeniedDocumentMatch[]> {
    const vector = toVectorLiteral(input.embedding);
    const halfvec = Prisma.raw(`halfvec(${input.dimension})`);
    const deniedFilter = buildDeniedFilter(input.scope);

    const vectorRows = await this.prisma.$queryRaw<{ documentId: string; title: string }[]>`
      SELECT ranked."documentId", ranked.title
      FROM (
        SELECT
          c.doc_id AS "documentId",
          d.title,
          1 - (e.embedding::${halfvec} <=> ${vector}::${halfvec}) AS similarity
        FROM embeddings e
        JOIN chunks c ON c.id = e.chunk_id
        JOIN documents d ON d.id = c.doc_id
        WHERE e.dimension = ${input.dimension}
          AND e.kb_id = ${input.kbId}::uuid
          ${deniedFilter}
        ORDER BY e.embedding::${halfvec} <=> ${vector}::${halfvec}
        LIMIT ${input.limit}
      ) AS ranked
      WHERE ranked.similarity >= ${input.minSimilarity}
    `;

    const keywordRows = await this.prisma.$queryRaw<{ documentId: string; title: string }[]>`
      SELECT ranked."documentId", ranked.title
      FROM (
        SELECT
          c.doc_id AS "documentId",
          d.title,
          paradedb.score(e.id) AS score
        FROM embeddings e
        JOIN chunks c ON c.id = e.chunk_id
        JOIN documents d ON d.id = c.doc_id
        WHERE e.dimension = ${input.dimension}
          AND e.kb_id = ${input.kbId}::uuid
          AND e.id @@@ paradedb.match('content', ${input.query})
          ${deniedFilter}
        ORDER BY score DESC
        LIMIT ${input.limit}
      ) AS ranked
      WHERE ranked.score >= ${input.minScore}
    `;

    const matches: DeniedDocumentMatch[] = [];
    const seen = new Set<string>();
    for (const row of [...vectorRows, ...keywordRows]) {
      if (seen.has(row.documentId)) {
        continue;
      }
      seen.add(row.documentId);
      matches.push({ documentId: row.documentId, title: row.title });
      if (matches.length >= input.limit) {
        break;
      }
    }
    return matches;
  }

  async findEmbeddings(chunkIds: string[], dimension: number): Promise<Map<string, number[]>> {
    if (chunkIds.length === 0) {
      return new Map();
    }

    const rows = await this.prisma.$queryRaw<EmbeddingRow[]>`
      SELECT chunk_id AS "chunkId", embedding::text AS embedding
      FROM embeddings
      WHERE dimension = ${dimension}
        AND chunk_id = ANY(${chunkIds}::uuid[])
    `;

    return new Map(rows.map((row) => [row.chunkId, fromVectorLiteral(row.embedding)] as const));
  }

  /**
   * One batched read for the top candidates' documents. Bounded by the small
   * number of selected documents; the payload cost is measured in T-032/P4.
   */
  async findDocumentChunks(
    documentIds: string[],
    scope: RetrievalScope,
  ): Promise<ContextChunkRow[]> {
    if (documentIds.length === 0) {
      return [];
    }

    return this.prisma.$queryRaw<ContextChunkRow[]>`
      SELECT
        id,
        doc_id AS "docId",
        parent_id AS "parentId",
        chunk_index AS "chunkIndex",
        content
      FROM chunks
      WHERE doc_id = ANY(${documentIds}::uuid[])
        AND acl_group_ids && ${scope.aclGroupIds}::uuid[]
        AND classification <= ${scope.maxClassification}
      ORDER BY doc_id, chunk_index
    `;
  }

  async findDocumentHeaders(documentIds: string[]): Promise<Map<string, string>> {
    if (documentIds.length === 0) {
      return new Map();
    }

    const rows = await this.prisma.$queryRaw<{ docId: string; content: string }[]>`
      SELECT DISTINCT ON (doc_id)
        doc_id AS "docId",
        content
      FROM chunks
      WHERE doc_id = ANY(${documentIds}::uuid[])
        AND parent_id IS NULL
      ORDER BY doc_id, chunk_index
    `;

    return new Map(rows.map((row) => [row.docId, row.content]));
  }
}

/**
 * ACL is pushed into the ANN query, not applied after it: the caller only ever
 * sees rows that pass both the group overlap and the classification ceiling.
 * Unknown/empty group sets match nothing (fail-closed).
 */
function buildAclFilter(scope: RetrievalScope): Prisma.Sql {
  return Prisma.sql`
    AND e.acl_group_ids && ${scope.aclGroupIds}::uuid[]
    AND e.classification <= ${scope.maxClassification}
  `;
}

function buildDeniedFilter(scope: RetrievalScope): Prisma.Sql {
  return Prisma.sql`
    AND NOT (
      e.acl_group_ids && ${scope.aclGroupIds}::uuid[]
      AND e.classification <= ${scope.maxClassification}
    )
  `;
}
