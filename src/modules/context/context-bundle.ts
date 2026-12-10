export const CONTEXT_ALIAS_PATTERN = /^c([1-9]\d*)$/;

export interface ContextItemInput {
  chunkId: string;
  chunkIds?: string[];
  documentId: string;
  documentTitle: string;
  content: string;
  chunkIndex: number;
  similarity: number;
}

export interface ContextItem {
  /** Model-facing alias, `c1`..`cN`, assigned only from retrieved context. */
  alias: string;
  /** Primary hit chunk used for citation storage. */
  chunkId: string;
  /** All hit chunks merged into this context. */
  chunkIds: string[];
  documentId: string;
  documentTitle: string;
  content: string;
  chunkIndex: number;
  similarity: number;
}

/**
 * Assigns stable `cN` aliases in ranked order. Aliases exist only for retrieved
 * context, so a model cannot cite anything that was not provided.
 */
export function buildContextItems(inputs: readonly ContextItemInput[]): ContextItem[] {
  return inputs.map((input, index) => ({
    alias: `c${index + 1}`,
    chunkId: input.chunkId,
    chunkIds: input.chunkIds && input.chunkIds.length > 0 ? [...input.chunkIds] : [input.chunkId],
    documentId: input.documentId,
    documentTitle: input.documentTitle,
    content: input.content,
    chunkIndex: input.chunkIndex,
    similarity: input.similarity,
  }));
}

export function findContextByAlias(
  items: readonly ContextItem[],
  alias: string,
): ContextItem | undefined {
  return items.find((item) => item.alias === alias);
}
