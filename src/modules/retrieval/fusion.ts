import type { KeywordSearchResult, VectorSearchResult } from './retrieval.repository';

export const RRF_K = 60;
export const RRF_VECTOR_WEIGHT = 0.7;
export const RRF_KEYWORD_WEIGHT = 0.3;

export interface FusedSearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  parentId: string | null;
  chunkIndex: number;
  vectorSimilarity?: number;
  keywordScore?: number;
  rrfScore: number;
}

export interface RrfOptions {
  k?: number;
  vectorWeight?: number;
  keywordWeight?: number;
}

/**
 * Reciprocal rank fusion of the vector and BM25 lists. A chunk returned by both
 * paths accumulates both contributions, while single-path results are retained
 * instead of being discarded.
 */
export function fuseResults(
  vectorResults: readonly VectorSearchResult[],
  keywordResults: readonly KeywordSearchResult[],
  options: RrfOptions = {},
): FusedSearchResult[] {
  const k = options.k ?? RRF_K;
  const vectorWeight = options.vectorWeight ?? RRF_VECTOR_WEIGHT;
  const keywordWeight = options.keywordWeight ?? RRF_KEYWORD_WEIGHT;

  if (!Number.isFinite(k) || k <= 0) {
    throw new Error('RRF k must be a positive number');
  }
  if (!Number.isFinite(vectorWeight) || vectorWeight < 0) {
    throw new Error('RRF vector weight must be a non-negative number');
  }
  if (!Number.isFinite(keywordWeight) || keywordWeight < 0) {
    throw new Error('RRF keyword weight must be a non-negative number');
  }

  const fused = new Map<string, FusedSearchResult>();

  const entryFor = (result: VectorSearchResult | KeywordSearchResult): FusedSearchResult => {
    let entry = fused.get(result.chunkId);
    if (!entry) {
      entry = {
        chunkId: result.chunkId,
        documentId: result.documentId,
        documentTitle: result.documentTitle,
        content: result.content,
        parentId: result.parentId,
        chunkIndex: result.chunkIndex,
        rrfScore: 0,
      };
      fused.set(result.chunkId, entry);
    }
    return entry;
  };

  vectorResults.forEach((result, index) => {
    const entry = entryFor(result);
    entry.vectorSimilarity = result.similarity;
    entry.rrfScore += vectorWeight / (k + index + 1);
  });

  keywordResults.forEach((result, index) => {
    const entry = entryFor(result);
    entry.keywordScore = result.score;
    entry.rrfScore += keywordWeight / (k + index + 1);
  });

  return [...fused.values()].sort(
    (left, right) => right.rrfScore - left.rrfScore || left.chunkId.localeCompare(right.chunkId),
  );
}
