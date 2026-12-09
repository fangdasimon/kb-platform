import { describe, expect, it } from 'vitest';

import { chunkText } from './fixed-chunker';

describe('chunkText', () => {
  it('splits text into fixed 512-character chunks', () => {
    const chunks = chunkText('a'.repeat(1025));

    expect(chunks.map((chunk) => chunk.length)).toEqual([512, 512, 1]);
  });

  it('returns one chunk when the text is exactly 512 characters', () => {
    expect(chunkText('a'.repeat(512))).toHaveLength(1);
  });

  it('returns no chunks for empty text', () => {
    expect(chunkText('')).toEqual([]);
  });

  it('rejects a non-positive chunk size', () => {
    expect(() => chunkText('a', 0)).toThrowError(/chunk size/);
  });
});
