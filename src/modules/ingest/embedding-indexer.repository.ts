export const EMBEDDING_INDEXER_REPOSITORY = Symbol('EMBEDDING_INDEXER_REPOSITORY');

export interface EmbeddableChunk {
  id: string;
  kbId: string;
  content: string;
  aclGroupIds: string[];
  classification: number;
}

export interface EmbeddingRecord {
  chunkId: string;
  kbId: string;
  dimension: number;
  embedding: number[];
  content: string;
  aclGroupIds: string[];
  classification: number;
}

export interface EmbeddingIndexerRepository {
  listChildChunks(documentId: string): Promise<EmbeddableChunk[]>;
  saveEmbeddings(rows: EmbeddingRecord[]): Promise<void>;
}
