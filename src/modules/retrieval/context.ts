import type { ContextChunkRow } from './retrieval.repository';

export const SHORT_CONTEXT_THRESHOLD = 350;
export const EXPANDED_CONTEXT_TARGET = 850;
const MAX_MERGED_CONTEXT_LENGTH = 8192;

export interface ContextCandidate {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  parentId: string | null;
  chunkIndex: number;
  similarity: number;
}

export interface ContextSource {
  chunkId: string;
  chunkIds: string[];
  documentId: string;
  documentTitle: string;
  content: string;
  chunkIndex: number;
  similarity: number;
}

interface ContextGroup {
  documentId: string;
  documentTitle: string;
  parentId: string | null;
  chunkIds: string[];
  content: string;
  startIndex: number;
  endIndex: number;
  similarity: number;
  order: number;
}

/**
 * Expands ranked hits into answer context:
 * 1. a child hit is replaced by its parent section (parent lookup);
 * 2. child hits that share a parent, and adjacent selected sections, become one
 *    context (adjacent merge);
 * 3. contexts shorter than 350 characters absorb neighbouring sections until
 *    they reach 850 (short-chunk expansion).
 */
export function buildContexts(
  candidates: readonly ContextCandidate[],
  chunks: readonly ContextChunkRow[],
): ContextSource[] {
  if (candidates.length === 0) {
    return [];
  }

  const rowsById = new Map(chunks.map((row) => [row.id, row]));
  const rowsByDocument = new Map<string, ContextChunkRow[]>();
  for (const row of chunks) {
    const rows = rowsByDocument.get(row.docId) ?? [];
    rows.push(row);
    rowsByDocument.set(row.docId, rows);
  }
  for (const rows of rowsByDocument.values()) {
    rows.sort((left, right) => left.chunkIndex - right.chunkIndex);
  }

  const groups = new Map<string, ContextGroup>();

  candidates.forEach((candidate, order) => {
    const hit = rowsById.get(candidate.chunkId);
    const parent = hit?.parentId ? rowsById.get(hit.parentId) : undefined;
    const key = `${candidate.documentId}:${parent?.id ?? candidate.chunkId}`;
    const existing = groups.get(key);

    if (existing) {
      if (!existing.chunkIds.includes(candidate.chunkId)) {
        existing.chunkIds.push(candidate.chunkId);
      }
      existing.similarity = Math.max(existing.similarity, candidate.similarity);
      return;
    }

    const content = parent?.content ?? hit?.content ?? candidate.content;
    const startIndex = parent?.chunkIndex ?? hit?.chunkIndex ?? candidate.chunkIndex;

    groups.set(key, {
      documentId: candidate.documentId,
      documentTitle: candidate.documentTitle,
      parentId: parent?.id ?? null,
      chunkIds: [candidate.chunkId],
      content,
      startIndex,
      endIndex: startIndex,
      similarity: candidate.similarity,
      order,
    });
  });

  const contexts = [...groups.values()].map((group) => {
    const expanded = expandShortGroup(group, rowsByDocument.get(group.documentId) ?? []);
    return {
      chunkId: group.chunkIds[0] ?? '',
      chunkIds: group.chunkIds,
      documentId: group.documentId,
      documentTitle: group.documentTitle,
      content: expanded,
      chunkIndex: group.startIndex,
      similarity: group.similarity,
      order: group.order,
      endIndex: group.endIndex,
    };
  });

  return mergeAdjacent(contexts)
    .sort((left, right) => left.order - right.order)
    .map((context) => ({
      chunkId: context.chunkId,
      chunkIds: context.chunkIds,
      documentId: context.documentId,
      documentTitle: context.documentTitle,
      content: context.content,
      chunkIndex: context.chunkIndex,
      similarity: context.similarity,
    }));
}

interface ExpandedContext extends ContextSource {
  order: number;
  endIndex: number;
}

function expandShortGroup(group: ContextGroup, rows: readonly ContextChunkRow[]): string {
  if (group.content.length >= SHORT_CONTEXT_THRESHOLD) {
    return group.content;
  }

  const parents = rows.filter((row) => row.parentId === null);
  const pool = parents.length > 0 ? parents : rows;
  let position = pool.findIndex((row) => row.chunkIndex === group.startIndex);
  if (position === -1) {
    position = pool.findIndex((row) => group.chunkIds.includes(row.id));
  }
  if (position === -1) {
    return group.content;
  }

  let content = group.content;
  for (let distance = 1; distance < pool.length * 2; distance += 1) {
    for (const index of [position - distance, position + distance]) {
      const row = pool[index];
      if (row && !content.includes(row.content)) {
        content = `${content}\n\n${row.content}`;
      }
      if (content.length >= EXPANDED_CONTEXT_TARGET) {
        return content;
      }
    }
    if (position - distance < 0 && position + distance >= pool.length) {
      break;
    }
  }

  return content;
}

function mergeAdjacent(contexts: ExpandedContext[]): ExpandedContext[] {
  const merged: ExpandedContext[] = [];

  for (const context of contexts) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.documentId === context.documentId &&
      context.chunkIndex <= previous.endIndex + 1 &&
      context.chunkIndex >= previous.chunkIndex
    ) {
      const combinedLength =
        previous.content.length +
        (previous.content.includes(context.content) ? 0 : context.content.length + 2);

      if (combinedLength <= MAX_MERGED_CONTEXT_LENGTH) {
        previous.content = previous.content.includes(context.content)
          ? previous.content
          : `${previous.content}\n\n${context.content}`;
        for (const chunkId of context.chunkIds) {
          if (!previous.chunkIds.includes(chunkId)) {
            previous.chunkIds.push(chunkId);
          }
        }
        previous.endIndex = Math.max(previous.endIndex, context.endIndex);
        previous.similarity = Math.max(previous.similarity, context.similarity);
        continue;
      }
    }

    merged.push(context);
  }

  return merged;
}
