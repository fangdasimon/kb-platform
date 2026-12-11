import { describe, expect, it } from 'vitest';

import {
  currentEntryPoint,
  currentRequestContext,
  currentRequestId,
  isValidRequestId,
  newRequestId,
  runWithRequestContext,
} from './request-context';

describe('request context', () => {
  it('has no context outside a run', () => {
    expect(currentRequestContext()).toBeUndefined();
    expect(currentRequestId()).toBeUndefined();
    expect(currentEntryPoint()).toBeUndefined();
  });

  it('propagates the context through async work', async () => {
    const seen = await runWithRequestContext(
      { requestId: 'req-1', entryPoint: 'http' },
      async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 1));
        return currentRequestContext();
      },
    );

    expect(seen).toEqual({ requestId: 'req-1', entryPoint: 'http' });
  });

  it('restores the outer context after a nested run', () => {
    runWithRequestContext({ requestId: 'outer', entryPoint: 'http' }, () => {
      runWithRequestContext({ requestId: 'inner', entryPoint: 'worker' }, () => {
        expect(currentRequestId()).toBe('inner');
      });
      expect(currentRequestId()).toBe('outer');
      expect(currentEntryPoint()).toBe('http');
    });
  });
});

describe('request id validation', () => {
  it('accepts generated ids and sane client ids', () => {
    expect(isValidRequestId(newRequestId())).toBe(true);
    expect(isValidRequestId('client-req_1234.abc:def')).toBe(true);
  });

  it('rejects empty, short, oversized and unsafe ids', () => {
    expect(isValidRequestId('')).toBe(false);
    expect(isValidRequestId('short')).toBe(false);
    expect(isValidRequestId('a'.repeat(129))).toBe(false);
    expect(isValidRequestId('bad id with spaces')).toBe(false);
    expect(isValidRequestId('line\nbreak-bad')).toBe(false);
    expect(isValidRequestId(undefined)).toBe(false);
    expect(isValidRequestId(42)).toBe(false);
  });
});
