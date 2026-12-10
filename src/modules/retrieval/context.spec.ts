import { describe, expect, it } from 'vitest';

import {
  buildContexts,
  type ContextCandidate,
  EXPANDED_CONTEXT_TARGET,
  SHORT_CONTEXT_THRESHOLD,
} from './context';
import type { ContextChunkRow } from './retrieval.repository';

function chunk(
  id: string,
  docId: string,
  chunkIndex: number,
  content: string,
  parentId: string | null = null,
): ContextChunkRow {
  return { id, docId, parentId, chunkIndex, content };
}

function candidate(chunkId: string, docId = 'doc-1', similarity = 0.9): ContextCandidate {
  return {
    chunkId,
    documentId: docId,
    documentTitle: `制度 ${docId}`,
    content: `candidate-${chunkId}`,
    parentId: null,
    chunkIndex: 0,
    similarity,
  };
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe('buildContexts', () => {
  it('locks the context assembly thresholds', () => {
    expect(SHORT_CONTEXT_THRESHOLD).toBe(350);
    expect(EXPANDED_CONTEXT_TARGET).toBe(850);
  });

  it('uses the parent content for a child hit', () => {
    const parentContent = 'P'.repeat(400);
    const contexts = buildContexts(
      [candidate('child')],
      [
        chunk('parent', 'doc-1', 0, parentContent),
        chunk('child', 'doc-1', 1, 'short child', 'parent'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkId).toBe('child');
    expect(contexts[0]?.content).toBe(parentContent);
    expect(contexts[0]?.chunkIndex).toBe(0);
  });

  it('merges child hits that share a parent', () => {
    const parentContent = 'P'.repeat(400);
    const contexts = buildContexts(
      [candidate('child-a'), candidate('child-b')],
      [
        chunk('parent', 'doc-1', 0, parentContent),
        chunk('child-a', 'doc-1', 1, 'a', 'parent'),
        chunk('child-b', 'doc-1', 2, 'b', 'parent'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkIds).toEqual(['child-a', 'child-b']);
    expect(contexts[0]?.content).toBe(parentContent);
    expect(contexts[0]?.similarity).toBe(0.9);
  });

  it('expands a short context in document order', () => {
    const contexts = buildContexts(
      [candidate('child-a')],
      [
        chunk('p0', 'doc-1', 0, 'A'.repeat(100)),
        chunk('child-a', 'doc-1', 1, 'short a', 'p0'),
        chunk('p1', 'doc-1', 2, 'B'.repeat(400)),
        chunk('child-b', 'doc-1', 3, 'short b', 'p1'),
        chunk('p2', 'doc-1', 4, 'C'.repeat(400)),
      ],
    );

    expect(contexts).toHaveLength(1);
    const content = contexts[0]?.content ?? '';
    expect(content.length).toBeGreaterThanOrEqual(EXPANDED_CONTEXT_TARGET);
    expect(content.indexOf('A'.repeat(100))).toBeLessThan(content.indexOf('B'.repeat(400)));
    expect(content.indexOf('B'.repeat(400))).toBeLessThan(content.indexOf('C'.repeat(400)));
  });

  it('merges adjacent parent sections in the real parent/child layout', () => {
    const contexts = buildContexts(
      [candidate('child-a'), candidate('child-b')],
      [
        chunk('p0', 'doc-1', 0, 'A'.repeat(400)),
        chunk('child-a', 'doc-1', 1, 'a', 'p0'),
        chunk('p1', 'doc-1', 2, 'B'.repeat(400)),
        chunk('child-b', 'doc-1', 3, 'b', 'p1'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkIds).toEqual(['child-a', 'child-b']);
    expect(contexts[0]?.content).toContain('A'.repeat(400));
    expect(contexts[0]?.content).toContain('B'.repeat(400));
  });

  it('merges adjacent sections regardless of candidate order', () => {
    const contexts = buildContexts(
      [candidate('child-b'), candidate('child-a')],
      [
        chunk('p0', 'doc-1', 0, 'A'.repeat(400)),
        chunk('child-a', 'doc-1', 1, 'a', 'p0'),
        chunk('p1', 'doc-1', 2, 'B'.repeat(400)),
        chunk('child-b', 'doc-1', 3, 'b', 'p1'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkIds).toEqual(expect.arrayContaining(['child-a', 'child-b']));
    expect(contexts[0]?.content).toContain('A'.repeat(400));
    expect(contexts[0]?.content).toContain('B'.repeat(400));
  });

  it('keeps one context when several hits share a short document', () => {
    const contexts = buildContexts(
      [candidate('child-a'), candidate('child-b')],
      [
        chunk('p0', 'doc-1', 0, 'A'.repeat(100)),
        chunk('child-a', 'doc-1', 1, 'a', 'p0'),
        chunk('p1', 'doc-1', 2, 'B'.repeat(100)),
        chunk('child-b', 'doc-1', 3, 'b', 'p1'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(countOccurrences(contexts[0]?.content ?? '', 'A'.repeat(100))).toBe(1);
    expect(countOccurrences(contexts[0]?.content ?? '', 'B'.repeat(100))).toBe(1);
  });

  it('stops expansion at the document boundary', () => {
    const contexts = buildContexts(
      [candidate('child')],
      [chunk('p0', 'doc-1', 0, 'A'.repeat(100)), chunk('child', 'doc-1', 1, 'short', 'p0')],
    );

    expect(contexts[0]?.content).toBe('A'.repeat(100));
  });

  it('falls back to the hit content when the parent is missing', () => {
    const contexts = buildContexts(
      [candidate('child')],
      [chunk('child', 'doc-1', 0, 'orphan content', 'missing-parent')],
    );

    expect(contexts[0]?.content).toBe('orphan content');
  });

  it('expands standalone chunks with neighbouring chunks', () => {
    const contexts = buildContexts(
      [candidate('r0')],
      [
        chunk('r0', 'doc-1', 0, 'A'.repeat(100)),
        chunk('r1', 'doc-1', 1, 'B'.repeat(400)),
        chunk('r2', 'doc-1', 2, 'C'.repeat(400)),
      ],
    );

    expect(contexts[0]?.content.length).toBeGreaterThanOrEqual(EXPANDED_CONTEXT_TARGET);
  });

  it('keeps candidate order across independent documents', () => {
    const contexts = buildContexts(
      [candidate('b', 'doc-1'), candidate('a', 'doc-2')],
      [chunk('a', 'doc-2', 0, 'A'.repeat(400)), chunk('b', 'doc-1', 0, 'B'.repeat(400))],
    );

    expect(contexts.map((context) => context.chunkId)).toEqual(['b', 'a']);
  });

  it('includes every section of a short document, not just the hit section', () => {
    const definition = `定义 ${'D'.repeat(500)}`;
    const inventory = `盘点 ${'I'.repeat(500)}`;
    const contexts = buildContexts(
      [candidate('child-b')],
      [
        chunk('p0', 'doc-1', 0, definition),
        chunk('child-a', 'doc-1', 1, definition, 'p0'),
        chunk('p1', 'doc-1', 2, inventory),
        chunk('child-b', 'doc-1', 3, inventory, 'p1'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.content).toContain('D'.repeat(500));
    expect(contexts[0]?.content).toContain('I'.repeat(500));
  });

  it('collapses non-adjacent hits from one short document into one context', () => {
    const contexts = buildContexts(
      [candidate('child-a'), candidate('child-c')],
      [
        chunk('p0', 'doc-1', 0, `A${'a'.repeat(500)}`),
        chunk('child-a', 'doc-1', 1, 'a', 'p0'),
        chunk('p1', 'doc-1', 2, `B${'b'.repeat(500)}`),
        chunk('child-b', 'doc-1', 3, 'b', 'p1'),
        chunk('p2', 'doc-1', 4, `C${'c'.repeat(500)}`),
        chunk('child-c', 'doc-1', 5, 'c', 'p2'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkIds).toEqual(['child-a', 'child-c']);
    expect(contexts[0]?.content).toContain('a'.repeat(500));
    expect(contexts[0]?.content).toContain('c'.repeat(500));
  });

  it('keeps section scope for documents above the whole-document limit', () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      chunk(`p${index}`, 'doc-1', index * 2, `S${index}${'x'.repeat(600)}`),
    );
    rows.push(chunk('child', 'doc-1', 11, 'hit', 'p5'));

    const contexts = buildContexts([candidate('child')], rows);

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.content).toContain('S5');
    expect(contexts[0]?.content).not.toContain('S0');
  });
});
