import { describe, expect, it } from 'vitest';

import { chunkMarkdownParentChild } from './parent-child-chunker';

describe('chunkMarkdownParentChild', () => {
  it('wraps each small section in one parent with one identical child', () => {
    const markdown = ['# 员工手册', '简介', '## 年假', '五天。', '## 病假', '需证明。'].join('\n');

    const parents = chunkMarkdownParentChild(markdown);

    expect(parents.map((parent) => parent.contextHeader)).toEqual([
      '# 员工手册',
      '# 员工手册\n## 年假',
      '# 员工手册\n## 病假',
    ]);
    expect(parents.every((parent) => parent.children.length === 1)).toBe(true);
    expect(parents.map((parent) => parent.children[0]?.content)).toEqual(
      parents.map((parent) => parent.content),
    );
  });

  it('splits oversized sections into bounded parents and children', () => {
    const paragraph = Array.from(
      { length: 40 },
      (_, index) => `第${index}条：员工每年享有带薪年假。`,
    ).join('');
    const markdown = ['# 员工手册', ...Array.from({ length: 40 }, () => paragraph)].join('\n\n');

    const parents = chunkMarkdownParentChild(markdown);

    expect(parents.length).toBeGreaterThan(1);
    expect(parents.every((parent) => parent.content.length <= 4096)).toBe(true);
    for (const parent of parents) {
      expect(parent.contextHeader).toBe('# 员工手册');
      expect(parent.children.length).toBeGreaterThan(0);
      for (const child of parent.children) {
        expect(child.content.length).toBeLessThanOrEqual(384);
        expect(child.content.length).toBeGreaterThan(0);
        expect(parent.content).toContain(child.content);
        expect(child.contextHeader).toBe(parent.contextHeader);
      }
      expect(parent.content.startsWith(parent.children[0]?.content ?? '')).toBe(true);
      expect(parent.content.trimEnd().endsWith(parent.children.at(-1)?.content ?? '')).toBe(true);
    }
  });

  it('keeps a positive overlap between consecutive children', () => {
    const paragraph = Array.from(
      { length: 60 },
      (_, index) => `第${index}条：员工享有年假，需提前申请。`,
    ).join('');
    const markdown = ['# 员工手册', paragraph].join('\n');

    const [parent] = chunkMarkdownParentChild(markdown);
    const children = parent?.children ?? [];

    expect(children.length).toBeGreaterThan(2);
    for (let index = 1; index < children.length; index += 1) {
      const previous = children[index - 1]?.content ?? '';
      const current = children[index]?.content ?? '';
      const overlap = sharedOverlap(previous, current);
      expect(overlap).toBeGreaterThan(0);
      expect(overlap).toBeLessThanOrEqual(76);
    }
  });

  it('handles CRLF paragraph boundaries', () => {
    const paragraph = '员工每年享有带薪年假。'.repeat(40);
    const markdown = ['# 员工手册', paragraph, paragraph, paragraph].join('\r\n\r\n');

    const parents = chunkMarkdownParentChild(markdown);

    expect(parents).toHaveLength(1);
    expect(parents[0]?.children.length).toBeGreaterThan(1);
    expect(parents[0]?.children.every((child) => parents[0]?.content.includes(child.content))).toBe(
      true,
    );
  });

  it('returns no parents for empty or whitespace-only input', () => {
    expect(chunkMarkdownParentChild('')).toEqual([]);
    expect(chunkMarkdownParentChild('  \n\n ')).toEqual([]);
  });

  it('rejects invalid parent/child sizes', () => {
    expect(() => chunkMarkdownParentChild('text', { parentSize: 10, childSize: 20 })).toThrowError(
      /childSize/,
    );
    expect(() =>
      chunkMarkdownParentChild('text', { childSize: 10, childOverlap: 10 }),
    ).toThrowError(/childOverlap/);
  });
});

function sharedOverlap(previous: string, current: string): number {
  const max = Math.min(previous.length, current.length);
  for (let length = max; length > 0; length -= 1) {
    if (previous.endsWith(current.slice(0, length))) {
      return length;
    }
  }
  return 0;
}
