export const INGEST_REPOSITORY = Symbol('INGEST_REPOSITORY');

export interface NewIngestDocument {
  id: string;
  kbId: string;
  title: string;
  sourceUri: string;
  classification: number;
  aclGroupIds: string[];
  contentMd5: string;
  sizeBytes: bigint;
  pageCount: number | null;
}

export interface ExistingIngestDocument {
  id: string;
  title: string;
  sourceUri: string;
}

export interface NewChunkRow {
  content: string;
  /** Index of this row's parent in the same array, or null for parent rows. */
  parentIndex: number | null;
}

export interface CreateDocumentWithChunksInput {
  document: NewIngestDocument;
  chunks: NewChunkRow[];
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

export interface IngestRepository {
  createDocumentWithChunks(input: CreateDocumentWithChunksInput): Promise<void>;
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
  knowledgeBaseExists(kbId: string): Promise<boolean>;
}
