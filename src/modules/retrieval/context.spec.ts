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
  chunkIndex: number,
  content: string,
  parentId: string | null = null,
): ContextChunkRow {
  return { id, docId: 'doc-1', parentId, chunkIndex, content };
}

function candidate(chunkId: string, similarity = 0.9): ContextCandidate {
  return {
    chunkId,
    documentId: 'doc-1',
    documentTitle: '制度',
    content: `candidate-${chunkId}`,
    parentId: null,
    chunkIndex: 0,
    similarity,
  };
}

describe('buildContexts', () => {
  it('locks the short-context thresholds', () => {
    expect(SHORT_CONTEXT_THRESHOLD).toBe(350);
    expect(EXPANDED_CONTEXT_TARGET).toBe(850);
  });

  it('uses the parent content for a child hit', () => {
    const parentContent = 'P'.repeat(400);
    const contexts = buildContexts(
      [candidate('child')],
      [chunk('parent', 0, parentContent), chunk('child', 1, 'short child', 'parent')],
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
        chunk('parent', 0, parentContent),
        chunk('child-a', 1, 'a', 'parent'),
        chunk('child-b', 2, 'b', 'parent'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkIds).toEqual(['child-a', 'child-b']);
    expect(contexts[0]?.content).toBe(parentContent);
    expect(contexts[0]?.similarity).toBe(0.9);
  });

  it('expands a short context to the target length with neighbouring sections', () => {
    const contexts = buildContexts(
      [candidate('child')],
      [
        chunk('p0', 0, 'A'.repeat(100)),
        chunk('p1', 1, 'B'.repeat(400)),
        chunk('p2', 2, 'C'.repeat(400)),
        chunk('child', 3, 'short child', 'p0'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.content.length).toBeGreaterThanOrEqual(EXPANDED_CONTEXT_TARGET);
    expect(contexts[0]?.content).toContain('B'.repeat(400));
    expect(contexts[0]?.content).toContain('C'.repeat(400));
  });

  it('merges adjacent selected sections', () => {
    const contexts = buildContexts(
      [candidate('child-a'), candidate('child-b')],
      [
        chunk('p0', 0, 'A'.repeat(400)),
        chunk('p1', 1, 'B'.repeat(400)),
        chunk('child-a', 2, 'a', 'p0'),
        chunk('child-b', 3, 'b', 'p1'),
      ],
    );

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.chunkIds).toEqual(['child-a', 'child-b']);
    expect(contexts[0]?.content).toContain('A'.repeat(400));
    expect(contexts[0]?.content).toContain('B'.repeat(400));
  });

  it('stops expansion at the document boundary', () => {
    const contexts = buildContexts(
      [candidate('child')],
      [chunk('p0', 0, 'A'.repeat(100)), chunk('child', 1, 'short', 'p0')],
    );

    expect(contexts[0]?.content).toBe('A'.repeat(100));
  });

  it('falls back to the hit content when the parent is missing', () => {
    const contexts = buildContexts(
      [candidate('child')],
      [chunk('child', 0, 'orphan content', 'missing-parent')],
    );

    expect(contexts[0]?.content).toBe('orphan content');
  });

  it('expands standalone chunks with neighbouring chunks', () => {
    const contexts = buildContexts(
      [candidate('r0')],
      [
        chunk('r0', 0, 'A'.repeat(100)),
        chunk('r1', 1, 'B'.repeat(400)),
        chunk('r2', 2, 'C'.repeat(400)),
      ],
    );

    expect(contexts[0]?.content.length).toBeGreaterThanOrEqual(EXPANDED_CONTEXT_TARGET);
  });

  it('keeps the candidate order for independent contexts', () => {
    const contexts = buildContexts(
      [candidate('b'), candidate('a')],
      [chunk('a', 0, 'A'.repeat(400)), chunk('b', 1, 'B'.repeat(400))],
    );

    expect(contexts.map((context) => context.chunkId)).toEqual(['b', 'a']);
  });
});
