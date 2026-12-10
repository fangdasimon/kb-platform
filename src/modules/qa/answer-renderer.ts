import type { QaReference } from './qa.repository';

export interface QaAnswer {
  answer: string;
  references: QaReference[];
}

/** Minimal source shape the renderer needs; ranking score is persisted as-is. */
export interface AnswerSource {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  similarity: number;
}

/**
 * Turns model citation aliases into user-facing `[n]` markers and collects the
 * matching chunk references. Unknown or malformed aliases are removed
 * fail-closed: a model must never be able to cite a chunk outside the retrieved
 * context. If the model produced no valid citation at all, the retrieved chunks
 * are appended as an explicitly labelled fallback so the answer still has a
 * traceable source list.
 */
export function renderAnswer(raw: string, results: AnswerSource[]): QaAnswer {
  const references: QaReference[] = [];
  const displayIndexes = new Map<number, number>();

  let answer = raw.replace(/<ref\s+id="c(\d+)"\s*\/>/g, (_match, alias: string) => {
    const index = Number(alias) - 1;
    const result = results[index];
    if (!result) {
      return '';
    }

    let displayIndex = displayIndexes.get(index);
    if (displayIndex === undefined) {
      displayIndex = references.length + 1;
      displayIndexes.set(index, displayIndex);
      references.push(toReference(result));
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
    references.push(...results.map(toReference));
  }

  if (references.length > 0) {
    const sources = references.map((reference, index) => `${index + 1}. 《${reference.title}》`);
    const label = cited ? '参考资料' : '参考资料（检索命中）';
    answer = `${answer}\n\n${label}：\n${sources.join('\n')}`;
  }

  return { answer, references };
}

function toReference(result: AnswerSource): QaReference {
  return {
    chunkId: result.chunkId,
    documentId: result.documentId,
    title: result.documentTitle,
    similarity: result.similarity,
  };
}
