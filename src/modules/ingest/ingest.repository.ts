export const INGEST_REPOSITORY = Symbol('INGEST_REPOSITORY');

export interface NewIngestDocument {
  id: string;
  kbId: string;
  title: string;
  sourceUri: string;
  classification: number;
  aclGroupIds: string[];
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

export interface IngestRepository {
  createDocumentWithChunks(input: CreateDocumentWithChunksInput): Promise<void>;
}
