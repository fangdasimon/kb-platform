export const RETRIEVAL_REPOSITORY = Symbol('RETRIEVAL_REPOSITORY');

export interface IndexEmbeddingInput {
  chunkId: string;
  kbId: string;
  content: string;
  aclGroupIds: string[];
  classification: number;
  embedding: number[];
  dimension: number;
}

export interface VectorSearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  similarity: number;
}

export interface VectorSearchInput {
  embedding: number[];
  dimension: number;
  kbId: string;
  limit: number;
}

export interface RetrievalRepository {
  indexEmbedding(input: IndexEmbeddingInput): Promise<void>;
  searchByVector(input: VectorSearchInput): Promise<VectorSearchResult[]>;
}
