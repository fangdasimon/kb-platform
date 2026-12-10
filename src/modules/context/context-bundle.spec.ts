import { describe, expect, it } from 'vitest';

import {
  buildContextItems,
  CONTEXT_ALIAS_PATTERN,
  type ContextItemInput,
  resolveContextAlias,
} from './context-bundle';

function input(chunkId: string, chunkIds?: string[]): ContextItemInput {
  return {
    chunkId,
    chunkIds,
    documentId: `doc-${chunkId}`,
    documentTitle: `制度 ${chunkId}`,
    content: `内容 ${chunkId}`,
    chunkIndex: 0,
    similarity: 0.9,
  };
}

describe('buildContextItems', () => {
  it('assigns c1..cN aliases in ranked order', () => {
    const items = buildContextItems([input('a'), input('b'), input('c')]);

    expect(items.map((item) => item.alias)).toEqual(['c1', 'c2', 'c3']);
    expect(items[0]?.chunkId).toBe('a');
  });

  it('keeps all merged chunk ids and falls back to the primary hit', () => {
    const items = buildContextItems([input('a', ['a', 'b']), input('c')]);

    expect(items[0]?.chunkIds).toEqual(['a', 'b']);
    expect(items[1]?.chunkIds).toEqual(['c']);
  });

  it('resolves items only by well-formed aliases that were actually assigned', () => {
    const items = buildContextItems([input('a'), input('b')]);

    expect(resolveContextAlias(items, 'c2')?.chunkId).toBe('b');
    expect(resolveContextAlias(items, 'c9')).toBeUndefined();
    expect(resolveContextAlias(items, 'x1')).toBeUndefined();
    expect(resolveContextAlias(items, 'c0')).toBeUndefined();
    expect(resolveContextAlias(items, 'c01')).toBeUndefined();
    expect(resolveContextAlias(items, 'C1')).toBeUndefined();
  });

  it('locks the alias format to cN starting at 1', () => {
    expect(CONTEXT_ALIAS_PATTERN.test('c1')).toBe(true);
    expect(CONTEXT_ALIAS_PATTERN.test('c12')).toBe(true);
    expect(CONTEXT_ALIAS_PATTERN.test('c0')).toBe(false);
    expect(CONTEXT_ALIAS_PATTERN.test('c01')).toBe(false);
    expect(CONTEXT_ALIAS_PATTERN.test('C1')).toBe(false);
  });
});
