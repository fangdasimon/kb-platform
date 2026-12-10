import { type ContextItem, resolveContextAlias } from '../context/context-bundle';
import type { QaReference } from './qa.repository';

export interface QaAnswer {
  answer: string;
  references: QaReference[];
}

/**
 * Turns model citation aliases into user-facing `[n]` markers and collects the
 * matching chunk references. Aliases resolve only against the context bundle
 * that was actually sent to the model; unknown or malformed aliases are removed
 * fail-closed. If no valid citation remains, all context items are appended as
 * an explicitly labelled fallback so the answer still has a traceable source
 * list.
 */
export function renderAnswer(raw: string, items: readonly ContextItem[]): QaAnswer {
  const references: QaReference[] = [];
  const displayIndexes = new Map<string, number>();

  let answer = raw.replace(/<ref\s+id="([^"]*)"\s*\/>/g, (_match, alias: string) => {
    const item = resolveContextAlias(items, alias);
    if (!item) {
      return '';
    }

    let displayIndex = displayIndexes.get(alias);
    if (displayIndex === undefined) {
      displayIndex = references.length + 1;
      displayIndexes.set(alias, displayIndex);
      references.push(toQaReference(item));
    }

    return `[${displayIndex}]`;
  });

  answer = answer
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/g, '')
    .replace(/<ref\b[^>]*\/>/g, '')
    .replace(/<\/?ref\b[^>]*>/g, '')
    .trim();

  const cited = references.length > 0;
  if (!cited && answer.length > 0 && !answer.includes('制度中没有规定')) {
    references.push(...toQaReferences(items));
  }

  if (references.length > 0) {
    const sources = references.map((reference, index) => `${index + 1}. 《${reference.title}》`);
    const label = cited ? '参考资料' : '参考资料（检索命中）';
    answer = `${answer}\n\n${label}：\n${sources.join('\n')}`;
  }

  return { answer, references };
}

export function toQaReference(item: ContextItem): QaReference {
  return {
    chunkId: item.chunkId,
    chunkIds: item.chunkIds,
    documentId: item.documentId,
    title: item.documentTitle,
    similarity: item.similarity,
  };
}

export function toQaReferences(items: readonly ContextItem[]): QaReference[] {
  return items.map(toQaReference);
}
