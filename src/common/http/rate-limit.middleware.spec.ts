import { EventEmitter } from 'node:events';

import { describe, expect, it, vi } from 'vitest';

import { runWithRequestContext } from '../logging/request-context';
import { MetricsService } from '../metrics/metrics.service';
import { createRateLimitMiddleware } from './rate-limit.middleware';
import { RateLimiter } from './rate-limiter';

interface FakeResponse extends EventEmitter {
  statusCode: number;
  body?: string;
  headers: Record<string, string>;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
}

function createResponse(): FakeResponse {
  const response = new EventEmitter() as FakeResponse;
  response.statusCode = 200;
  response.headers = {};
  response.setHeader = (name, value) => {
    response.headers[name.toLowerCase()] = value;
  };
  response.end = (body) => {
    response.body = body;
  };
  return response;
}

function createLimiter(): RateLimiter {
  return new RateLimiter({ perMinute: 1, burst: 1, globalPerMinute: 10_000 });
}

describe('rate limit middleware', () => {
  it('skips health and metrics probes', () => {
    const checkMany = vi.fn().mockReturnValue({ allowed: true, scope: 'identity' });
    const limiter = { checkMany } as unknown as RateLimiter;
    const middleware = createRateLimitMiddleware({
      limiter,
      metrics: new MetricsService('kb-test'),
      enabled: true,
    });

    for (const path of ['/health', '/metrics']) {
      const next = vi.fn();
      middleware({ method: 'GET', originalUrl: path, headers: {} }, createResponse(), next);
      expect(next).toHaveBeenCalledTimes(1);
    }
    expect(checkMany).not.toHaveBeenCalled();
  });

  it('skips the SPA shell but still limits API paths', () => {
    const checkMany = vi.fn().mockReturnValue({ allowed: true, scope: 'identity' });
    const limiter = { checkMany } as unknown as RateLimiter;
    const middleware = createRateLimitMiddleware({
      limiter,
      metrics: new MetricsService('kb-test'),
      enabled: true,
    });

    const skipped: Array<[string, string]> = [
      ['GET', '/'],
      ['GET', '/ui'],
      ['GET', '/ui/'],
      ['GET', '/ui/assets/index.js'],
      ['HEAD', '/ui/kbs'],
    ];
    for (const [method, path] of skipped) {
      const next = vi.fn();
      middleware({ method, originalUrl: path, headers: {} }, createResponse(), next);
      expect(next).toHaveBeenCalledTimes(1);
    }
    expect(checkMany).not.toHaveBeenCalled();

    middleware(
      { method: 'GET', originalUrl: '/admin/kbs', headers: {} },
      createResponse(),
      vi.fn(),
    );
    middleware({ method: 'POST', originalUrl: '/ui/', headers: {} }, createResponse(), vi.fn());
    expect(checkMany).toHaveBeenCalledTimes(2);
  });

  it('returns a 429 envelope with Retry-After and counts the rejection', async () => {
    const metrics = new MetricsService('kb-test');
    const middleware = createRateLimitMiddleware({
      limiter: createLimiter(),
      metrics,
      enabled: true,
    });
    const request = {
      method: 'POST',
      originalUrl: '/qa/stream',
      headers: { 'x-union-id': 'union-1' },
      socket: { remoteAddress: '127.0.0.1' },
    };
    const firstNext = vi.fn();
    middleware(request, createResponse(), firstNext);
    expect(firstNext).toHaveBeenCalledTimes(1);

    const response = createResponse();
    runWithRequestContext({ requestId: 'req-429', entryPoint: 'http' }, () => {
      middleware(request, response, vi.fn());
    });

    expect(response.statusCode).toBe(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect((request as { metricsRoute?: string }).metricsRoute).toBe('rate_limited');
    expect(JSON.parse(response.body ?? '{}')).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'too many requests',
        requestId: 'req-429',
      },
    });
    const text = await metrics.render();
    expect(text).toMatch(/kb_rate_limited_total\{[^}]*scope="identity"[^}]*\} 1/);
  });

  it('keys by a hash of the union id and falls back to the peer address', () => {
    const checks: string[] = [];
    const limiter = {
      checkMany: (keys: string[]) => {
        checks.push(...keys);
        return { allowed: true, scope: 'identity' as const, retryAfterMs: 0 };
      },
    } as unknown as RateLimiter;
    const middleware = createRateLimitMiddleware({
      limiter,
      metrics: new MetricsService('kb-test'),
      enabled: true,
    });

    middleware(
      { method: 'GET', originalUrl: '/documents', headers: { 'x-union-id': 'union-1' } },
      createResponse(),
      vi.fn(),
    );
    middleware(
      {
        method: 'GET',
        originalUrl: '/documents',
        headers: {},
        socket: { remoteAddress: '10.0.0.7' },
      },
      createResponse(),
      vi.fn(),
    );

    expect(checks[0]).toMatch(/^u:[0-9a-f]{64}$/);
    expect(checks[0]).not.toContain('union-1');
    expect(checks[1]).toBe('ip:10.0.0.7');
  });

  it('prefers the trusted proxy client address over the socket peer', () => {
    const checks: string[] = [];
    const limiter = {
      checkMany: (keys: string[]) => {
        checks.push(...keys);
        return { allowed: true, scope: 'identity' as const, retryAfterMs: 0 };
      },
    } as unknown as RateLimiter;
    const middleware = createRateLimitMiddleware({
      limiter,
      metrics: new MetricsService('kb-test'),
      enabled: true,
    });

    middleware(
      {
        method: 'GET',
        originalUrl: '/documents',
        headers: {},
        ip: '203.0.113.9',
        socket: { remoteAddress: '172.18.0.5' },
      },
      createResponse(),
      vi.fn(),
    );

    expect(checks).toEqual(['ip:203.0.113.9']);
  });

  it('prefers the session hash and ignores a dev header in production', () => {
    const checks: string[] = [];
    const limiter = {
      checkMany: (keys: string[]) => {
        checks.push(...keys);
        return { allowed: true, scope: 'identity' as const, retryAfterMs: 0 };
      },
    } as unknown as RateLimiter;
    const middleware = createRateLimitMiddleware({
      limiter,
      metrics: new MetricsService('kb-test'),
      enabled: true,
      trustIdentityHeader: false,
    });

    middleware(
      {
        method: 'GET',
        originalUrl: '/admin/kbs',
        headers: { cookie: 'kb_session=session-1', 'x-union-id': 'spoofed' },
      },
      createResponse(),
      vi.fn(),
    );
    middleware(
      {
        method: 'GET',
        originalUrl: '/admin/kbs',
        headers: { 'x-union-id': 'spoofed' },
        socket: { remoteAddress: '10.0.0.8' },
      },
      createResponse(),
      vi.fn(),
    );

    expect(checks[0]).toMatch(/^s:[0-9a-f]{64}$/);
    expect(checks[0]).not.toContain('session-1');
    expect(checks[1]).toBe('ip:unknown');
    expect(checks[2]).toBe('ip:10.0.0.8');
  });

  it('does not let random session cookies bypass the peer bucket', () => {
    const keys: string[] = [];
    const limiter = {
      checkMany: vi.fn((requestKeys: string[]) => {
        keys.push(...requestKeys);
        return { allowed: true, scope: 'identity' as const, retryAfterMs: 0 };
      }),
    } as unknown as RateLimiter;
    const middleware = createRateLimitMiddleware({
      limiter,
      metrics: new MetricsService('kb-test'),
      enabled: true,
    });

    const request = (cookie: string) => ({
      method: 'GET',
      originalUrl: '/admin/kbs',
      headers: { cookie: `kb_session=${cookie}` },
      socket: { remoteAddress: '10.0.0.9' },
    });
    middleware(request('a'), createResponse(), vi.fn());
    middleware(request('b'), createResponse(), vi.fn());

    expect(keys).toEqual([
      expect.stringMatching(/^s:/),
      'ip:10.0.0.9',
      expect.stringMatching(/^s:/),
      'ip:10.0.0.9',
    ]);
  });

  it('does nothing when disabled', () => {
    const checkMany = vi.fn();
    const limiter = { checkMany } as unknown as RateLimiter;
    const next = vi.fn();
    createRateLimitMiddleware({
      limiter,
      metrics: new MetricsService('kb-test'),
      enabled: false,
    })({ method: 'GET', originalUrl: '/qa/stream', headers: {} }, createResponse(), next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(checkMany).not.toHaveBeenCalled();
  });
});
