import { createHash } from 'node:crypto';

import { currentRequestId } from '../logging/request-context';
import type { MetricsService } from '../metrics/metrics.service';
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

    const decision = options.limiter.check(identityKey(request));
    if (decision.allowed) {
      next();
      return;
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
  };
}

function identityKey(request: RateLimitRequest): string {
  const header = request.headers['x-union-id'];
  const unionId = Array.isArray(header) ? header[0] : header;
  if (unionId?.trim()) {
    // Keep raw identities out of long-lived in-memory keys.
    return `u:${createHash('sha256').update(unionId.trim()).digest('hex')}`;
  }
  return `ip:${request.socket?.remoteAddress ?? request.ip ?? 'unknown'}`;
}
