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
  content: string;
  similarity: number;
}

export interface RetrievalRepository {
  indexEmbedding(input: IndexEmbeddingInput): Promise<void>;
  searchByVector(
    embedding: number[],
    dimension: number,
    limit: number,
  ): Promise<VectorSearchResult[]>;
}
