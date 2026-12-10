import type { ContextChunkRow } from './retrieval.repository';

export const SHORT_CONTEXT_THRESHOLD = 350;
export const EXPANDED_CONTEXT_TARGET = 850;
export const WHOLE_DOCUMENT_CONTEXT_LENGTH = 4096;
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
  rows: ContextChunkRow[];
  chunkIds: string[];
  similarity: number;
  order: number;
}

/**
 * Expands ranked hits into answer context. The stored layout is parent N,
 * children N+1..M, next parent M+1, so spans are computed from the parent's last
 * child. Groups are merged by document span first (adjacent merge), then short
 * groups absorb neighbouring sections until 850 characters. Rows are emitted in
 * chunk order, and a row belongs to at most one context.
 */
export function buildContexts(
  candidates: readonly ContextCandidate[],
  chunks: readonly ContextChunkRow[],
): ContextSource[] {
  if (candidates.length === 0) {
    return [];
  }

  const rowsById = new Map(chunks.map((row) => [row.id, row]));
  const rowsByDocument = groupRowsByDocument(chunks);
  const groups = groupCandidates(candidates, rowsById);
  const merged = mergeByDocumentSpan([...groups.values()], rowsByDocument);
  const scoped = includeWholeShortDocuments(merged, rowsByDocument);
  const consumed = new Set(scoped.flatMap((group) => group.rows.map((row) => row.id)));

  return scoped
    .map((group) => expandGroup(group, rowsByDocument.get(group.documentId) ?? [], consumed))
    .sort((left, right) => left.order - right.order)
    .map((group) => toContextSource(group));
}

function groupRowsByDocument(chunks: readonly ContextChunkRow[]): Map<string, ContextChunkRow[]> {
  const rowsByDocument = new Map<string, ContextChunkRow[]>();
  for (const row of chunks) {
    const rows = rowsByDocument.get(row.docId) ?? [];
    rows.push(row);
    rowsByDocument.set(row.docId, rows);
  }
  for (const rows of rowsByDocument.values()) {
    rows.sort((left, right) => left.chunkIndex - right.chunkIndex);
  }
  return rowsByDocument;
}

function groupCandidates(
  candidates: readonly ContextCandidate[],
  rowsById: ReadonlyMap<string, ContextChunkRow>,
): Map<string, ContextGroup> {
  const groups = new Map<string, ContextGroup>();

  candidates.forEach((candidate, order) => {
    const hit = rowsById.get(candidate.chunkId);
    const parent = hit?.parentId ? rowsById.get(hit.parentId) : undefined;
    const baseRow = parent ??
      hit ?? {
        id: candidate.chunkId,
        docId: candidate.documentId,
        parentId: candidate.parentId,
        chunkIndex: candidate.chunkIndex,
        content: candidate.content,
      };
    const key = `${candidate.documentId}:${parent?.id ?? candidate.chunkId}`;
    const existing = groups.get(key);

    if (existing) {
      if (!existing.chunkIds.includes(candidate.chunkId)) {
        existing.chunkIds.push(candidate.chunkId);
      }
      existing.similarity = Math.max(existing.similarity, candidate.similarity);
      return;
    }

    groups.set(key, {
      documentId: candidate.documentId,
      documentTitle: candidate.documentTitle,
      rows: [baseRow],
      chunkIds: [candidate.chunkId],
      similarity: candidate.similarity,
      order,
    });
  });

  return groups;
}

function mergeByDocumentSpan(
  groups: ContextGroup[],
  rowsByDocument: ReadonlyMap<string, readonly ContextChunkRow[]>,
): ContextGroup[] {
  const byDocument = new Map<string, ContextGroup[]>();
  for (const group of groups) {
    const documentGroups = byDocument.get(group.documentId) ?? [];
    documentGroups.push(group);
    byDocument.set(group.documentId, documentGroups);
  }

  const merged: ContextGroup[] = [];

  for (const [documentId, documentGroups] of byDocument) {
    const rows = rowsByDocument.get(documentId) ?? [];
    const spanOf = (group: ContextGroup): { start: number; end: number } => {
      const indices = group.rows.map((row) => row.chunkIndex);
      if (indices.length === 0) {
        return { start: 0, end: 0 };
      }
      const start = Math.min(...indices);
      const end = Math.max(
        ...indices,
        ...group.rows.map((row) => lastChildIndex(row.chunkIndex, rows)),
      );
      return { start, end };
    };

    const sorted = [...documentGroups].sort(
      (left, right) => spanOf(left).start - spanOf(right).start,
    );

    for (const group of sorted) {
      const previous = merged[merged.length - 1];
      if (
        previous &&
        previous.documentId === documentId &&
        spanOf(group).start <= spanOf(previous).end + 1
      ) {
        previous.rows = uniqueRows([...previous.rows, ...group.rows]);
        for (const chunkId of group.chunkIds) {
          if (!previous.chunkIds.includes(chunkId)) {
            previous.chunkIds.push(chunkId);
          }
        }
        previous.similarity = Math.max(previous.similarity, group.similarity);
        previous.order = Math.min(previous.order, group.order);
        continue;
      }
      merged.push({
        ...group,
        rows: [...group.rows],
        chunkIds: [...group.chunkIds],
      });
    }
  }

  return merged;
}

function lastChildIndex(parentIndex: number, rows: readonly ContextChunkRow[]): number {
  const parent = rows.find((row) => row.chunkIndex === parentIndex && row.parentId === null);
  if (!parent) {
    return parentIndex;
  }

  let end = parent.chunkIndex;
  for (const row of rows) {
    if (row.parentId === parent.id) {
      end = Math.max(end, row.chunkIndex);
    }
  }
  return end;
}

/**
 * Short documents are kept whole. A question often needs facts from several
 * sections (a definition and a rule), while document-level MMR deliberately
 * keeps only one hit per document. Long documents stay section-scoped so four
 * contexts still fit the answer budget.
 */
function includeWholeShortDocuments(
  groups: readonly ContextGroup[],
  rowsByDocument: ReadonlyMap<string, readonly ContextChunkRow[]>,
): ContextGroup[] {
  const groupsByDocument = new Map<string, ContextGroup[]>();
  for (const group of groups) {
    const documentGroups = groupsByDocument.get(group.documentId) ?? [];
    documentGroups.push(group);
    groupsByDocument.set(group.documentId, documentGroups);
  }

  const scoped: ContextGroup[] = [];
  for (const [documentId, documentGroups] of groupsByDocument) {
    const parents = (rowsByDocument.get(documentId) ?? []).filter((row) => row.parentId === null);
    const parentLength = parents.reduce((total, row) => total + row.content.length, 0);
    if (parents.length === 0 || parentLength > WHOLE_DOCUMENT_CONTEXT_LENGTH) {
      scoped.push(...documentGroups);
      continue;
    }

    scoped.push({
      documentId,
      documentTitle: documentGroups[0]?.documentTitle ?? '',
      rows: [...parents].sort((left, right) => left.chunkIndex - right.chunkIndex),
      chunkIds: [...new Set(documentGroups.flatMap((group) => group.chunkIds))],
      similarity: Math.max(...documentGroups.map((group) => group.similarity)),
      order: Math.min(...documentGroups.map((group) => group.order)),
    });
  }

  return scoped;
}

function expandGroup(
  group: ContextGroup,
  documentRows: readonly ContextChunkRow[],
  consumed: Set<string>,
): ContextGroup {
  let contentLength = group.rows.reduce((total, row) => total + row.content.length, 0);
  if (contentLength >= SHORT_CONTEXT_THRESHOLD || documentRows.length === 0) {
    return group;
  }

  const parents = documentRows.filter((row) => row.parentId === null);
  const pool = parents.length > 0 ? parents : documentRows;
  const startIndex = Math.min(...group.rows.map((row) => row.chunkIndex));
  let position = pool.findIndex((row) => row.chunkIndex === startIndex);
  if (position === -1) {
    position = pool.findIndex((row) => group.rows.some((base) => base.id === row.id));
  }
  if (position === -1) {
    return group;
  }

  const rows = [...group.rows];

  for (let distance = 1; distance < pool.length * 2; distance += 1) {
    for (const index of [position - distance, position + distance]) {
      const row = pool[index];
      if (!row || consumed.has(row.id)) {
        continue;
      }
      consumed.add(row.id);
      rows.push(row);
      contentLength += row.content.length + 2;
      if (contentLength >= EXPANDED_CONTEXT_TARGET) {
        return { ...group, rows: uniqueRows(rows) };
      }
    }
    if (position - distance < 0 && position + distance >= pool.length) {
      break;
    }
  }

  return { ...group, rows: uniqueRows(rows) };
}

function uniqueRows(rows: readonly ContextChunkRow[]): ContextChunkRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return [...byId.values()].sort((left, right) => left.chunkIndex - right.chunkIndex);
}

function toContextSource(group: ContextGroup): ContextSource {
  const content = group.rows.map((row) => row.content).join('\n\n');
  const startIndex =
    group.rows.length > 0 ? Math.min(...group.rows.map((row) => row.chunkIndex)) : 0;

  return {
    chunkId: group.chunkIds[0] ?? '',
    chunkIds: group.chunkIds,
    documentId: group.documentId,
    documentTitle: group.documentTitle,
    content: content.slice(0, MAX_MERGED_CONTEXT_LENGTH),
    chunkIndex: startIndex,
    similarity: group.similarity,
  };
}
