import { describe, expect, it, vi } from 'vitest';

import { CircuitBreaker, CircuitOpenError } from './circuit-breaker';

function createClock(start = 1_000): { now: () => number; advance: (ms: number) => void } {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('CircuitBreaker', () => {
  it('opens after the failure threshold and fails fast during cooldown', async () => {
    const clock = createClock();
    const breaker = new CircuitBreaker({
      failureThreshold: 2,
      cooldownMs: 5_000,
      now: clock.now,
    });
    const operation = vi.fn().mockRejectedValue(new Error('down'));

    await expect(breaker.execute(operation)).rejects.toThrow('down');
    await expect(breaker.execute(operation)).rejects.toThrow('down');
    expect(breaker.getState()).toBe('open');

    await expect(breaker.execute(operation)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('allows one probe after cooldown and closes on success', async () => {
    const clock = createClock();
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: clock.now,
    });

    await expect(breaker.execute(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(breaker.getState()).toBe('open');

    clock.advance(1_000);
    await expect(breaker.execute(() => Promise.resolve('ok'))).resolves.toBe('ok');
    expect(breaker.getState()).toBe('closed');
  });

  it('reopens when the half-open probe fails', async () => {
    const clock = createClock();
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: clock.now,
    });

    await expect(breaker.execute(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    clock.advance(1_000);
    await expect(breaker.execute(() => Promise.reject(new Error('still down')))).rejects.toThrow(
      'still down',
    );
    expect(breaker.getState()).toBe('open');
    await expect(breaker.execute(() => Promise.resolve('x'))).rejects.toBeInstanceOf(
      CircuitOpenError,
    );
  });

  it('does not count failures that the predicate excludes', async () => {
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: createClock().now,
      isFailure: () => false,
    });

    await expect(breaker.execute(() => Promise.reject(new Error('client error')))).rejects.toThrow(
      'client error',
    );
    expect(breaker.getState()).toBe('closed');
  });

  it('only lets one probe through when half-open', async () => {
    const clock = createClock();
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: clock.now,
    });
    await expect(breaker.execute(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    clock.advance(1_000);

    let release: (value: string) => void = () => undefined;
    const probe = breaker.execute(
      () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    );

    await expect(breaker.execute(() => Promise.resolve('second'))).rejects.toBeInstanceOf(
      CircuitOpenError,
    );
    release('probe-ok');
    await expect(probe).resolves.toBe('probe-ok');
    expect(breaker.getState()).toBe('closed');
  });

  it('starts the cooldown when a slow operation fails, not when it started', async () => {
    const clock = createClock();
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: clock.now,
    });

    await expect(
      breaker.execute(() => {
        clock.advance(60_000);
        return Promise.reject(new Error('slow timeout'));
      }),
    ).rejects.toThrow('slow timeout');

    expect(breaker.getState()).toBe('open');
    // The 60s operation already outlived the cooldown; if openUntil were based
    // on the start time, this call would incorrectly be allowed as a probe.
    await expect(breaker.execute(() => Promise.resolve('probe'))).rejects.toBeInstanceOf(
      CircuitOpenError,
    );
  });

  it('does not close a circuit opened by another request when a stale request succeeds', async () => {
    const clock = createClock();
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: clock.now,
    });

    let release: (value: string) => void = () => undefined;
    const slow = breaker.execute(
      () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    );

    await expect(breaker.execute(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(breaker.getState()).toBe('open');

    release('stale success');
    await expect(slow).resolves.toBe('stale success');
    expect(breaker.getState()).toBe('open');
  });

  it('reports the remaining cooldown', async () => {
    const clock = createClock();
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 2_000,
      now: clock.now,
    });
    await expect(breaker.execute(() => Promise.reject(new Error('down')))).rejects.toThrow('down');

    try {
      await breaker.execute(() => Promise.resolve('x'));
      throw new Error('expected CircuitOpenError');
    } catch (error) {
      expect(error).toBeInstanceOf(CircuitOpenError);
      expect((error as CircuitOpenError).retryAfterMs).toBeGreaterThan(0);
    }
  });
});
