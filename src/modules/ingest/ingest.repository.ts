export const INGEST_REPOSITORY = Symbol('INGEST_REPOSITORY');

export interface NewIngestDocument {
  id: string;
  kbId: string;
  title: string;
  sourceUri: string;
  classification: number;
  aclGroupIds: string[];
}

export interface CreateDocumentWithChunksInput {
  document: NewIngestDocument;
  chunkContents: string[];
}

export interface IngestRepository {
  createDocumentWithChunks(input: CreateDocumentWithChunksInput): Promise<void>;
}
