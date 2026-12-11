import { describe, expect, it, vi } from 'vitest';

import { retryWithBackoff } from './retry';

function retryAfterError(ms: number): Error {
  return Object.assign(new Error('rate limited'), { retryAfterMs: ms });
}

describe('retryWithBackoff', () => {
  it('retries with exponential backoff and returns the first success', async () => {
    const operation = vi
      .fn()
      .mockRejectedValueOnce(new Error('first'))
      .mockRejectedValueOnce(new Error('second'))
      .mockResolvedValue('ok');
    const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);

    const result = await retryWithBackoff(operation, {
      maxAttempts: 3,
      baseDelayMs: 100,
      jitterRatio: 0,
      sleep,
    });

    expect(result).toBe('ok');
    expect(operation).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200]);
  });

  it('honours a retryAfterMs hint from the error', async () => {
    const operation = vi.fn().mockRejectedValueOnce(retryAfterError(1_000)).mockResolvedValue('ok');
    const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);

    await retryWithBackoff(operation, {
      maxAttempts: 2,
      baseDelayMs: 50,
      jitterRatio: 0,
      sleep,
    });

    expect(sleep).toHaveBeenCalledWith(1_000);
  });

  it('stops at maxAttempts and rethrows the last error', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('always down'));
    const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);

    await expect(
      retryWithBackoff(operation, {
        maxAttempts: 3,
        baseDelayMs: 10,
        jitterRatio: 0,
        sleep,
      }),
    ).rejects.toThrow('always down');

    expect(operation).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('does not retry when shouldRetry rejects the error', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('bad request'));
    const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);

    await expect(
      retryWithBackoff(operation, {
        maxAttempts: 3,
        baseDelayMs: 10,
        shouldRetry: () => false,
        sleep,
      }),
    ).rejects.toThrow('bad request');

    expect(operation).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('caps the delay and applies jitter within bounds', async () => {
    const operation = vi
      .fn()
      .mockRejectedValueOnce(new Error('a'))
      .mockRejectedValueOnce(new Error('b'))
      .mockResolvedValue('ok');
    const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);

    await retryWithBackoff(operation, {
      maxAttempts: 3,
      baseDelayMs: 1_000,
      maxDelayMs: 1_200,
      jitterRatio: 0.2,
      random: () => 1,
      sleep,
    });

    // Attempt 1: 1000 capped at 1200, then jitter x1.2 = 1200.
    // Attempt 2: 2000 capped at 1200, then jitter x1.2 = 1440.
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1_200, 1_440]);
  });

  it('validates its options', async () => {
    await expect(
      retryWithBackoff(() => Promise.resolve('x'), { maxAttempts: 0, baseDelayMs: 1 }),
    ).rejects.toThrow(/maxAttempts/);
    await expect(
      retryWithBackoff(() => Promise.resolve('x'), { maxAttempts: 1, baseDelayMs: -1 }),
    ).rejects.toThrow(/baseDelayMs/);
  });
});
