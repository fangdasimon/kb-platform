export const INGEST_REPOSITORY = Symbol('INGEST_REPOSITORY');

export interface ExistingIngestDocument {
  id: string;
}

export interface NewChunkRow {
  content: string;
  /** Index of this row's parent in the same array, or null for parent rows. */
  parentIndex: number | null;
}

export interface PendingDocumentInput {
  id: string;
  kbId: string;
  title: string;
  sourceUri: string;
  classification: number;
  aclGroupIds: string[];
  contentMd5: string;
  sizeBytes: bigint;
}

export interface ProcessingDocument {
  id: string;
  kbId: string;
  title: string;
  sourceUri: string;
  classification: number;
  aclGroupIds: string[];
}

export interface IngestKnowledgeBase {
  id: string;
  classification: number;
  aclGroupIds: string[];
  ownerDeptId: string;
  ownerDeptPath: string;
}

export interface IngestRepository {
  createPendingDocument(input: PendingDocumentInput): Promise<void>;
  deleteDocument(documentId: string): Promise<void>;
  findForProcessing(documentId: string): Promise<ProcessingDocument | null>;
  updatePageCount(documentId: string, pageCount: number | null): Promise<void>;
  replaceChunks(
    documentId: string,
    kbId: string,
    aclGroupIds: string[],
    classification: number,
    chunks: NewChunkRow[],
  ): Promise<void>;
  findByKbAndMd5(kbId: string, contentMd5: string): Promise<ExistingIngestDocument | null>;
  findKnowledgeBase(kbId: string): Promise<IngestKnowledgeBase | null>;
  findAclGroupIds(groupIds: string[]): Promise<string[]>;
  findDeptSubtreeGroup(departmentId: string): Promise<string | null>;
}
