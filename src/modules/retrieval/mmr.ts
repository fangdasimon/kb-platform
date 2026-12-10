import type { RerankedSearchResult } from './rerank.service';

export const COMPOSITE_MODEL_WEIGHT = 0.6;
export const COMPOSITE_RETRIEVAL_WEIGHT = 0.3;
export const COMPOSITE_SOURCE_WEIGHT = 0.1;
export const MMR_LAMBDA = 0.7;
export const MMR_TOP_N = 10;

export interface RankedCandidate extends RerankedSearchResult {
  compositeScore: number;
}

export interface CompositeScoreInput {
  rerankScore?: number;
  rrfScore: number;
  maxRrfScore: number;
  sourceScore?: number;
}

export function compositeScore(input: CompositeScoreInput): number {
  const model = clamp01(input.rerankScore ?? 0);
  const retrieval = input.maxRrfScore > 0 ? clamp01(input.rrfScore / input.maxRrfScore) : 0;
  const source = clamp01(input.sourceScore ?? 1);

  return (
    COMPOSITE_MODEL_WEIGHT * model +
    COMPOSITE_RETRIEVAL_WEIGHT * retrieval +
    COMPOSITE_SOURCE_WEIGHT * source
  );
}

export function rankByComposite(
  candidates: readonly RerankedSearchResult[],
  sourceScore: number | ((candidate: RerankedSearchResult) => number) = 1,
): RankedCandidate[] {
  const maxRrfScore = Math.max(0, ...candidates.map((candidate) => candidate.rrfScore));
  const resolveSourceScore = typeof sourceScore === 'function' ? sourceScore : () => sourceScore;

  return candidates
    .map((candidate) => ({
      ...candidate,
      compositeScore: compositeScore({
        rerankScore: candidate.rerankScore,
        rrfScore: candidate.rrfScore,
        maxRrfScore,
        sourceScore: resolveSourceScore(candidate),
      }),
    }))
    .sort(
      (left, right) =>
        right.compositeScore - left.compositeScore || left.chunkId.localeCompare(right.chunkId),
    );
}

export interface MmrOptions {
  lambda?: number;
  topN?: number;
}

/**
 * Maximal marginal relevance over composite relevance. Diversity is the maximum
 * cosine similarity to already-selected candidates; negative cosine counts as
 * diversity (standard MMR), and missing embeddings count as zero similarity so
 * ranking gracefully degrades to composite order.
 */
export function mmrSelect(
  candidates: readonly RankedCandidate[],
  embeddings: ReadonlyMap<string, number[]>,
  options: MmrOptions = {},
): RankedCandidate[] {
  const lambda = options.lambda ?? MMR_LAMBDA;
  const topN = options.topN ?? MMR_TOP_N;

  if (!Number.isFinite(lambda) || lambda < 0 || lambda > 1) {
    throw new Error('MMR lambda must be between 0 and 1');
  }
  if (!Number.isInteger(topN) || topN < 1) {
    throw new Error('MMR topN must be a positive integer');
  }

  const remaining = [...candidates];
  const selected: RankedCandidate[] = [];

  while (remaining.length > 0 && selected.length < topN) {
    let bestIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      if (!candidate) {
        continue;
      }

      const maxSimilarity =
        selected.length === 0
          ? 0
          : Math.max(
              ...selected.map((picked) =>
                cosineSimilarity(embeddings.get(candidate.chunkId), embeddings.get(picked.chunkId)),
              ),
            );
      const score = lambda * candidate.compositeScore - (1 - lambda) * maxSimilarity;

      if (
        score > bestScore + 1e-12 ||
        (Math.abs(score - bestScore) <= 1e-12 &&
          candidate.chunkId < (remaining[bestIndex]?.chunkId ?? ''))
      ) {
        bestScore = score;
        bestIndex = index;
      }
    }

    const [picked] = remaining.splice(bestIndex, 1);
    if (!picked) {
      break;
    }
    selected.push(picked);
  }

  return selected;
}

export function cosineSimilarity(
  left: readonly number[] | undefined,
  right: readonly number[] | undefined,
): number {
  if (!left || !right || left.length !== right.length || left.length === 0) {
    return 0;
  }

  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;
    dot += leftValue * rightValue;
    leftNorm += leftValue * leftValue;
    rightNorm += rightValue * rightValue;
  }

  if (leftNorm === 0 || rightNorm === 0) {
    return 0;
  }

  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(Math.max(value, 0), 1);
}
