import { describe, expect, it } from 'vitest';

import { validateEnv } from './env.schema';

describe('validateEnv', () => {
  it('names the missing NODE_ENV field', () => {
    expect(() => validateEnv({})).toThrowError(/NODE_ENV/);
  });

  it('applies safe defaults', () => {
    expect(validateEnv({ NODE_ENV: 'test' })).toEqual({
      NODE_ENV: 'test',
      PORT: 3000,
      LOG_FULL_CONTENT: false,
    });
  });

  it('coerces PORT to a number', () => {
    expect(validateEnv({ NODE_ENV: 'test', PORT: '3100' }).PORT).toBe(3100);
  });

  it('rejects an out-of-range PORT', () => {
    expect(() => validateEnv({ NODE_ENV: 'test', PORT: '0' })).toThrowError(/PORT/);
  });

  it('parses LOG_FULL_CONTENT as a boolean', () => {
    expect(validateEnv({ NODE_ENV: 'test', LOG_FULL_CONTENT: 'true' }).LOG_FULL_CONTENT).toBe(true);
  });
});
