import { describe, expect, it } from 'vitest';

import type { ContextItem } from '../context/context-bundle';
import { renderAnswer } from './answer-renderer';

const items: ContextItem[] = [
  {
    alias: 'c1',
    chunkId: 'chunk-1',
    chunkIds: ['chunk-1'],
    documentId: 'doc-1',
    documentTitle: '员工手册',
    content: '年假 5 天。',
    chunkIndex: 0,
    similarity: 0.95,
  },
  {
    alias: 'c2',
    chunkId: 'chunk-2',
    chunkIds: ['chunk-2', 'chunk-3'],
    documentId: 'doc-2',
    documentTitle: '考勤制度',
    content: '需提前申请。',
    chunkIndex: 0,
    similarity: 0.8,
  },
];

describe('renderAnswer', () => {
  it('maps aliases to display numbers and deduplicates repeated citations', () => {
    const rendered = renderAnswer(
      '年假 5 天<ref id="c1"/>，需申请<ref id="c2"/>。<ref id="c1"/>',
      items,
    );

    expect(rendered.answer).toBe(
      '年假 5 天[1]，需申请[2]。[1]\n\n参考资料：\n1. 《员工手册》\n2. 《考勤制度》',
    );
    expect(rendered.references.map((reference) => reference.chunkId)).toEqual([
      'chunk-1',
      'chunk-2',
    ]);
    expect(rendered.references[1]?.chunkIds).toEqual(['chunk-2', 'chunk-3']);
  });

  it('resolves by bundle alias even when array order does not match', () => {
    const reversed = [items[1], items[0]] as ContextItem[];

    const rendered = renderAnswer('年假 5 天<ref id="c1"/>', reversed);

    // Position-based lookup would pick the c2 item (考勤制度) here.
    expect(rendered.references[0]?.chunkId).toBe('chunk-1');
    expect(rendered.references[0]?.title).toBe('员工手册');
    expect(rendered.answer).toBe('年假 5 天[1]\n\n参考资料：\n1. 《员工手册》');
  });

  it('drops unknown and malformed aliases, then falls back to retrieved sources', () => {
    const rendered = renderAnswer(
      '年假 5 天<ref id="c0"/><ref id="c01"/><ref id="C1"/><ref id="c9"/><ref id="c1"></ref>',
      items,
    );

    expect(rendered.answer).toBe(
      '年假 5 天\n\n参考资料（检索命中）：\n1. 《员工手册》\n2. 《考勤制度》',
    );
    expect(rendered.references).toHaveLength(2);
    expect(rendered.answer).not.toContain('[1]');
  });

  it('does not attach sources to an explicit no-answer reply', () => {
    const rendered = renderAnswer('制度中没有规定。', items);

    expect(rendered.answer).toBe('制度中没有规定。');
    expect(rendered.references).toEqual([]);
  });
});
