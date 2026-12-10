export const RERANK_PROVIDER = Symbol('RERANK_PROVIDER');

export interface RerankDocumentResult {
  index: number;
  score: number;
}

export interface RerankProvider {
  rerank(query: string, documents: string[], topN?: number): Promise<RerankDocumentResult[]>;
}
