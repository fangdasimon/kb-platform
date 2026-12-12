import { createHash } from 'node:crypto';

import { currentRequestId } from '../logging/request-context';
import type { MetricsService } from '../metrics/metrics.service';
import { readCookie } from './cookie';
import type { RateLimiter } from './rate-limiter';
import { pathWithoutQuery } from './request-path';

const SKIPPED_PATHS = new Set(['/health', '/metrics']);

interface RateLimitRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  ip?: string;
  metricsRoute?: string;
}

interface RateLimitResponse {
  statusCode?: number;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
}

type NextFunction = (error?: unknown) => void;

export interface RateLimitMiddlewareOptions {
  limiter: RateLimiter;
  metrics: MetricsService;
  enabled: boolean;
  /** Session cookie name; requests with a session are keyed by its hash. */
  sessionCookieName?: string;
  /** Dev-only: accept x-union-id as identity when there is no session. */
  trustIdentityHeader?: boolean;
}

/**
 * Per-identity (hashed union id) and per-peer token buckets. Health and
 * metrics probes are never limited so scrapes and liveness checks stay up.
 * The SPA shell and its static assets are also exempt: one page load makes
 * several requests and must not consume an admin's API burst budget.
 */
export function createRateLimitMiddleware(
  options: RateLimitMiddlewareOptions,
): (request: RateLimitRequest, response: RateLimitResponse, next: NextFunction) => void {
  return (request, response, next) => {
    if (!options.enabled) {
      next();
      return;
    }

    const path = pathWithoutQuery(request);
    const method = (request.method ?? 'GET').toUpperCase();
    const isUiShell =
      (path === '/' || path === '/ui' || path.startsWith('/ui/')) &&
      (method === 'GET' || method === 'HEAD');
    if (SKIPPED_PATHS.has(path) || isUiShell) {
      next();
      return;
    }

    // Always include the peer IP bucket. Without it a caller could rotate
    // random session cookies (or dev headers) to get a fresh identity bucket
    // and starve everyone through the shared global bucket.
    for (const key of identityKeys(request, options)) {
      const decision = options.limiter.check(key);
      if (decision.allowed) {
        continue;
      }

      options.metrics.recordRateLimited(decision.scope);
      // Rejections happen before routing; give the HTTP metrics middleware a
      // bounded label instead of falling back to "unmatched".
      request.metricsRoute = 'rate_limited';
      response.statusCode = 429;
      response.setHeader(
        'retry-after',
        String(Math.max(1, Math.ceil(decision.retryAfterMs / 1_000))),
      );
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(
        JSON.stringify({
          error: {
            code: 'RATE_LIMITED',
            message: 'too many requests',
            requestId: currentRequestId() ?? null,
          },
        }),
      );
      return;
    }
    next();
  };
}

function identityKeys(request: RateLimitRequest, options: RateLimitMiddlewareOptions): string[] {
  const peer = `ip:${request.socket?.remoteAddress ?? request.ip ?? 'unknown'}`;
  const sessionId = readCookie(request.headers.cookie, options.sessionCookieName ?? 'kb_session');
  if (sessionId) {
    // A session key alone is spoofable with a random cookie; keep the peer
    // bucket so rotating the cookie cannot create unlimited identities.
    return [`s:${createHash('sha256').update(sessionId).digest('hex')}`, peer];
  }
  if (options.trustIdentityHeader ?? true) {
    const header = request.headers['x-union-id'];
    const unionId = Array.isArray(header) ? header[0] : header;
    if (unionId?.trim()) {
      // Dev-only channel: per-identity buckets keep API tests isolated.
      return [`u:${createHash('sha256').update(unionId.trim()).digest('hex')}`];
    }
  }
  return [peer];
}
