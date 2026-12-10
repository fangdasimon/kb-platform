import { describe, expect, it } from 'vitest';

import { fromVectorLiteral, toVectorLiteral } from './vector';

describe('vector literals', () => {
  it('round-trips a numeric vector', () => {
    const vector = [0.1, -0.2, 3];

    expect(fromVectorLiteral(toVectorLiteral(vector))).toEqual(vector);
  });

  it('parses pgvector text with spaces', () => {
    expect(fromVectorLiteral('[0.1, 0.2, 0.3]')).toEqual([0.1, 0.2, 0.3]);
  });

  it('rejects malformed literals', () => {
    expect(() => fromVectorLiteral('0.1,0.2')).toThrowError(/vector/);
    expect(() => fromVectorLiteral('[0.1,abc]')).toThrowError(/vector/);
    expect(() => fromVectorLiteral('[]')).toThrowError(/empty/);
  });
});
