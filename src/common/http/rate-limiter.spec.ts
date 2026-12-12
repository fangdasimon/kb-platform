import { describe, expect, it } from 'vitest';

import { RateLimiter } from './rate-limiter';

function createClock(start = 10_000): { now: () => number; advance: (ms: number) => void } {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('RateLimiter', () => {
  it('allows a burst, then denies until the bucket refills', () => {
    const clock = createClock();
    const limiter = new RateLimiter({
      perMinute: 60,
      burst: 2,
      globalPerMinute: 10_000,
      now: clock.now,
    });

    expect(limiter.check('u:a').allowed).toBe(true);
    expect(limiter.check('u:a').allowed).toBe(true);
    const denied = limiter.check('u:a');
    expect(denied).toMatchObject({ allowed: false, scope: 'identity' });
    expect(denied.retryAfterMs).toBeGreaterThan(0);

    clock.advance(1_000);
    expect(limiter.check('u:a').allowed).toBe(true);
  });

  it('consumes exactly one global token for a multi-key request', () => {
    const clock = createClock();
    const limiter = new RateLimiter({
      perMinute: 60,
      burst: 2,
      globalPerMinute: 2,
      now: clock.now,
    });

    expect(limiter.checkMany(['s:a', 'ip:a']).allowed).toBe(true);
    expect(limiter.checkMany(['s:b', 'ip:b']).allowed).toBe(true);
    expect(limiter.checkMany(['s:c', 'ip:c'])).toMatchObject({
      allowed: false,
      scope: 'global',
    });
  });

  it('isolates identities', () => {
    const clock = createClock();
    const limiter = new RateLimiter({
      perMinute: 60,
      burst: 1,
      globalPerMinute: 10_000,
      now: clock.now,
    });

    expect(limiter.check('u:a').allowed).toBe(true);
    expect(limiter.check('u:a').allowed).toBe(false);
    expect(limiter.check('u:b').allowed).toBe(true);
  });

  it('enforces a global cap across identities', () => {
    const clock = createClock();
    const limiter = new RateLimiter({
      perMinute: 60,
      burst: 1,
      globalPerMinute: 120,
      now: clock.now,
    });

    expect(limiter.check('u:a').allowed).toBe(true);
    expect(limiter.check('u:b').allowed).toBe(true);
    const denied = limiter.check('u:c');
    expect(denied).toMatchObject({ allowed: false, scope: 'global' });

    clock.advance(500);
    expect(limiter.check('u:c').allowed).toBe(true);
  });

  it('rejects invalid options', () => {
    expect(() => new RateLimiter({ perMinute: 0, burst: 1, globalPerMinute: 10 })).toThrow(
      /perMinute/,
    );
    expect(() => new RateLimiter({ perMinute: 60, burst: 0, globalPerMinute: 10 })).toThrow(
      /burst/,
    );
  });
});
