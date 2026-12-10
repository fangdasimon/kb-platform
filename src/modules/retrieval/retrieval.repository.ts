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
  parentId: string | null;
  chunkIndex: number;
  similarity: number;
}

export interface ContextChunkRow {
  id: string;
  docId: string;
  parentId: string | null;
  chunkIndex: number;
  content: string;
}

export interface RetrievalScope {
  /** Groups the caller belongs to; empty means no document is visible. */
  aclGroupIds: string[];
  /** Highest classification (0..2) the caller may read. */
  maxClassification: number;
}

export interface VectorSearchInput {
  embedding: number[];
  dimension: number;
  kbId: string;
  limit: number;
  minSimilarity: number;
  scope?: RetrievalScope;
}

export interface KeywordSearchInput {
  query: string;
  kbId: string;
  dimension: number;
  limit: number;
  minScore: number;
  scope?: RetrievalScope;
}

export interface KeywordSearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  parentId: string | null;
  chunkIndex: number;
  score: number;
}

export interface RetrievalRepository {
  indexEmbedding(input: IndexEmbeddingInput): Promise<void>;
  searchByVector(input: VectorSearchInput): Promise<VectorSearchResult[]>;
  searchByKeyword(input: KeywordSearchInput): Promise<KeywordSearchResult[]>;
  findEmbeddings(chunkIds: string[], dimension: number): Promise<Map<string, number[]>>;
  findDocumentChunks(documentIds: string[]): Promise<ContextChunkRow[]>;
  /** First parent chunk per document, used to read its status header. */
  findDocumentHeaders(documentIds: string[]): Promise<Map<string, string>>;
}
