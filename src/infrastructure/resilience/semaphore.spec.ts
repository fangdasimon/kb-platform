import { describe, expect, it } from 'vitest';

import { Semaphore, SemaphoreTimeoutError } from './semaphore';

describe('Semaphore', () => {
  it('limits concurrency and releases slots', async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire(100);
    expect(semaphore.getAvailable()).toBe(0);

    await expect(semaphore.acquire(10)).rejects.toBeInstanceOf(SemaphoreTimeoutError);

    release();
    expect(semaphore.getAvailable()).toBe(1);
    const second = await semaphore.acquire(10);
    second();
  });

  it('wakes a queued waiter when a slot is released', async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire(100);

    const queued = semaphore.acquire(1_000);
    const acquired = queued.then((releaseQueued) => {
      releaseQueued();
      return 'acquired';
    });

    release();
    await expect(acquired).resolves.toBe('acquired');
  });

  it('rejects invalid limits', () => {
    expect(() => new Semaphore(0)).toThrow(/limit/);
    expect(() => new Semaphore(1.5)).toThrow(/limit/);
  });
});
