import { describe, expect, it } from 'vitest';

import { splitText } from './text-splitter';

describe('splitText', () => {
  it('returns the text unchanged when it fits in one chunk', () => {
    expect(splitText('short text', { chunkSize: 20 })).toEqual(['short text']);
  });

  it('splits paragraphs before lines and sentences', () => {
    const paragraph1 = '第一段内容。'.repeat(4);
    const paragraph2 = '第二段内容。'.repeat(4);
    const paragraph3 = '第三段内容。'.repeat(4);

    const chunks = splitText(`${paragraph1}\n\n${paragraph2}\n\n${paragraph3}`, {
      chunkSize: 40,
      overlap: 0,
    });

    expect(chunks.map((chunk) => chunk.trim())).toEqual([paragraph1, paragraph2, paragraph3]);
    expect(chunks.every((chunk) => chunk.length <= 40)).toBe(true);
  });

  it('recursively splits a single long paragraph at sentence boundaries', () => {
    const chunks = splitText('第一句话。第二句话。第三句话。第四句话。', {
      chunkSize: 14,
      overlap: 6,
    });

    expect(chunks).toEqual([
      '第一句话。第二句话。',
      '第二句话。第三句话。',
      '第三句话。第四句话。',
    ]);
  });

  it('does not cut words when a long paragraph has no configured separator', () => {
    const text = 'alpha beta gamma delta epsilon zeta';

    const chunks = splitText(text, { chunkSize: 18, overlap: 0 });

    expect(chunks.every((chunk) => chunk.trim().split(/\s+/).every(Boolean))).toBe(true);
    expect(chunks.map((chunk) => chunk.trim())).toEqual(['alpha beta gamma', 'delta epsilon zeta']);
    expect(chunks.join('')).toBe(text);
  });

  it('hard-splits a single token longer than the chunk size', () => {
    expect(splitText('x'.repeat(25), { chunkSize: 10, overlap: 0 })).toEqual([
      'x'.repeat(10),
      'x'.repeat(10),
      'x'.repeat(5),
    ]);
  });

  it('does not split a token that follows a leading whitespace unit', () => {
    const text = `${'x'.repeat(9)}\n\n ${'a'.repeat(10)}`;

    const chunks = splitText(text, { chunkSize: 10, overlap: 0 });

    expect(chunks).toEqual([`${'x'.repeat(9)}\n`, 'a'.repeat(10)]);
  });

  it('tries single newlines before sentence punctuation', () => {
    const text = `aaa\n${'b'.repeat(15)}。ccc`;

    const chunks = splitText(text, { chunkSize: 20, overlap: 0 });

    expect(chunks[0]).toBe('aaa\n');
  });

  it('prefers double newlines over single newlines', () => {
    const first = `${'a'.repeat(30)}\n${'b'.repeat(30)}`;
    const second = `${'c'.repeat(30)}\n${'d'.repeat(30)}`;

    const chunks = splitText(`${first}\n\n${second}`, { chunkSize: 100, overlap: 0 });

    expect(chunks).toEqual([`${first}\n\n`, second]);
  });

  it('treats CRLF paragraph breaks the same as LF', () => {
    const first = '第一段内容。'.repeat(40);
    const second = '第二段内容。'.repeat(40);

    const lf = splitText(`${first}\n\n${second}`, { chunkSize: 512, overlap: 80 });
    const crlf = splitText(`${first}\r\n\r\n${second}`, { chunkSize: 512, overlap: 80 });

    expect(crlf).toEqual(lf);
  });

  it('keeps overlap inside a trailing unit that exceeds the overlap budget', () => {
    const firstParagraph = '这是第一段的一句话。'.repeat(33);
    const secondParagraph = '第二段内容。'.repeat(34);
    const chunks = splitText(`${firstParagraph}\n\n${secondParagraph}`, {
      chunkSize: 512,
      overlap: 80,
    });

    expect(chunks).toHaveLength(2);
    const second = chunks[1] ?? '';
    expect(second.length).toBeGreaterThan(secondParagraph.length);
    expect(second.endsWith(secondParagraph)).toBe(true);
    const overlap = second.slice(0, second.length - secondParagraph.length);
    expect(firstParagraph.endsWith(overlap.trimEnd())).toBe(true);
    expect(second.length).toBeLessThanOrEqual(512);
  });

  it('returns no chunks for empty or whitespace-only input', () => {
    expect(splitText('')).toEqual([]);
    expect(splitText('   \n\n ')).toEqual([]);
  });

  it('does not emit empty chunks', () => {
    const chunks = splitText('aaa\n\n\n\nbbb', { chunkSize: 5, overlap: 2 });

    expect(chunks.every((chunk) => chunk.trim().length > 0)).toBe(true);
  });

  it('rejects invalid chunk size and overlap', () => {
    expect(() => splitText('text', { chunkSize: 0 })).toThrowError(/chunkSize/);
    expect(() => splitText('text', { overlap: -1 })).toThrowError(/overlap/);
    expect(() => splitText('text', { chunkSize: 10, overlap: 10 })).toThrowError(/overlap/);
  });
});
