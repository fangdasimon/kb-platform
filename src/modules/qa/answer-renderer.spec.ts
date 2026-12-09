import { describe, expect, it } from 'vitest';

import type { VectorSearchResult } from '../retrieval/retrieval.repository';
import { renderAnswer } from './answer-renderer';

const results: VectorSearchResult[] = [
  {
    chunkId: 'chunk-1',
    documentId: 'doc-1',
    documentTitle: '员工手册',
    content: '年假 5 天。',
    similarity: 0.95,
  },
  {
    chunkId: 'chunk-2',
    documentId: 'doc-2',
    documentTitle: '考勤制度',
    content: '需提前申请。',
    similarity: 0.8,
  },
];

describe('renderAnswer', () => {
  it('maps aliases to display numbers and deduplicates repeated citations', () => {
    const rendered = renderAnswer(
      '年假 5 天<ref id="c1"/>，需申请<ref id="c2"/>。<ref id="c1"/>',
      results,
    );

    expect(rendered.answer).toBe(
      '年假 5 天[1]，需申请[2]。[1]\n\n参考资料：\n1. 《员工手册》\n2. 《考勤制度》',
    );
    expect(rendered.references.map((reference) => reference.chunkId)).toEqual([
      'chunk-1',
      'chunk-2',
    ]);
  });

  it('drops unknown and malformed aliases, then falls back to retrieved sources', () => {
    const rendered = renderAnswer('年假 5 天<ref id="c9"/><ref id="c1"></ref>', results);

    expect(rendered.answer).toBe(
      '年假 5 天\n\n参考资料（检索命中）：\n1. 《员工手册》\n2. 《考勤制度》',
    );
    expect(rendered.references).toHaveLength(2);
  });

  it('does not attach sources to an explicit no-answer reply', () => {
    const rendered = renderAnswer('制度中没有规定。', results);

    expect(rendered.answer).toBe('制度中没有规定。');
    expect(rendered.references).toEqual([]);
  });
});
