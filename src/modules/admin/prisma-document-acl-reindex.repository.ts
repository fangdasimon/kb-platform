import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  AclReindexCounts,
  DocumentAclReindexRepository,
  KnowledgeBaseReindexCounts,
  ReindexDocumentRef,
} from './document-acl-reindex.repository';

@Injectable()
export class PrismaDocumentAclReindexRepository implements DocumentAclReindexRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findDocument(documentId: string): Promise<ReindexDocumentRef | null> {
    return this.prisma.document.findUnique({
      where: { id: documentId },
      select: { id: true, kbId: true },
    });
  }

  async findKnowledgeBase(kbId: string): Promise<{ id: string } | null> {
    return this.prisma.knowledgeBase.findUnique({ where: { id: kbId }, select: { id: true } });
  }

  /**
   * Documents are the source of truth. The chunks/embeddings copies are
   * refreshed from them so a partial write or a stalled ACL propagation cannot
   * leave retrieval serving the previous groups.
   */
  async reindexDocument(documentId: string): Promise<AclReindexCounts> {
    const [chunks, embeddings] = await this.prisma.$transaction([
      this.prisma.$executeRaw`
        UPDATE chunks c
        SET acl_group_ids = d.acl_group_ids,
            classification = d.classification
        FROM documents d
        WHERE c.doc_id = d.id
          AND d.id = ${documentId}::uuid
      `,
      this.prisma.$executeRaw`
        UPDATE embeddings e
        SET acl_group_ids = c.acl_group_ids,
            classification = c.classification
        FROM chunks c
        WHERE e.chunk_id = c.id
          AND c.doc_id = ${documentId}::uuid
      `,
    ]);
    return { chunks, embeddings };
  }

  async reindexKnowledgeBase(kbId: string): Promise<KnowledgeBaseReindexCounts> {
    const [chunks, embeddings] = await this.prisma.$transaction([
      this.prisma.$executeRaw`
        UPDATE chunks c
        SET acl_group_ids = d.acl_group_ids,
            classification = d.classification
        FROM documents d
        WHERE c.doc_id = d.id
          AND d.kb_id = ${kbId}::uuid
      `,
      this.prisma.$executeRaw`
        UPDATE embeddings e
        SET acl_group_ids = c.acl_group_ids,
            classification = c.classification
        FROM chunks c
        WHERE e.chunk_id = c.id
          AND c.kb_id = ${kbId}::uuid
      `,
    ]);
    const documents = await this.prisma.document.count({ where: { kbId } });
    return { documents, chunks, embeddings };
  }
}
