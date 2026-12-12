export const DOCUMENT_ACL_REINDEX_REPOSITORY = Symbol('DOCUMENT_ACL_REINDEX_REPOSITORY');

export interface AclReindexCounts {
  chunks: number;
  embeddings: number;
}

export interface KnowledgeBaseReindexCounts extends AclReindexCounts {
  documents: number;
}

export interface ReindexDocumentRef {
  id: string;
  kbId: string;
}

export interface DocumentAclReindexRepository {
  findDocument(documentId: string): Promise<ReindexDocumentRef | null>;
  findKnowledgeBase(kbId: string): Promise<{ id: string } | null>;
  reindexDocument(documentId: string): Promise<AclReindexCounts>;
  reindexKnowledgeBase(kbId: string): Promise<KnowledgeBaseReindexCounts>;
}
