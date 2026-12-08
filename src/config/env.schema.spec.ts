import { describe, expect, it } from 'vitest';

import { validateEnv } from './env.schema';

const DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/kb?schema=public';

describe('validateEnv', () => {
  it('names the missing NODE_ENV field', () => {
    expect(() => validateEnv({})).toThrowError(/NODE_ENV/);
  });

  it('names the missing DATABASE_URL field', () => {
    expect(() => validateEnv({ NODE_ENV: 'test' })).toThrowError(/DATABASE_URL/);
  });

  it('applies safe defaults', () => {
    expect(validateEnv({ NODE_ENV: 'test', DATABASE_URL })).toEqual({
      NODE_ENV: 'test',
      PORT: 3000,
      LOG_FULL_CONTENT: false,
      DATABASE_URL,
    });
  });

  it('coerces PORT to a number', () => {
    expect(validateEnv({ NODE_ENV: 'test', DATABASE_URL, PORT: '3100' }).PORT).toBe(3100);
  });

  it('rejects an out-of-range PORT', () => {
    expect(() => validateEnv({ NODE_ENV: 'test', DATABASE_URL, PORT: '0' })).toThrowError(/PORT/);
  });

  it('parses LOG_FULL_CONTENT as a boolean', () => {
    expect(
      validateEnv({ NODE_ENV: 'test', DATABASE_URL, LOG_FULL_CONTENT: 'true' }).LOG_FULL_CONTENT,
    ).toBe(true);
  });

  it('rejects an invalid DATABASE_URL', () => {
    expect(() => validateEnv({ NODE_ENV: 'test', DATABASE_URL: 'not-a-url' })).toThrowError(
      /DATABASE_URL/,
    );
  });
});
