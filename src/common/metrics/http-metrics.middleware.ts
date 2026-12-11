import type { MetricsService } from './metrics.service';

interface RouteAwareRequest {
  method?: string;
  baseUrl?: string;
  route?: { path?: string };
  /** Set by middlewares that reject before routing (e.g. rate limiting). */
  metricsRoute?: string;
}

interface OutgoingResponseLike {
  statusCode?: number;
  once: (event: 'finish' | 'close', listener: () => void) => unknown;
}

type NextFunction = (error?: unknown) => void;

export interface HttpMetricsMiddlewareOptions {
  metrics: MetricsService;
}

/**
 * Records RED signals per route template. It must run after the router matched
 * so `route.path` is available; unmatched requests use a constant label.
 */
export function createHttpMetricsMiddleware(
  options: HttpMetricsMiddlewareOptions,
): (request: RouteAwareRequest, response: OutgoingResponseLike, next: NextFunction) => void {
  return (request, response, next) => {
    const done = options.metrics.trackInFlight();
    const startedAt = process.hrtime.bigint();
    let recorded = false;

    const finish = (): void => {
      if (recorded) {
        return;
      }
      recorded = true;
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      options.metrics.observeHttp({
        method: request.method ?? 'UNKNOWN',
        route: routeLabel(request),
        status: response.statusCode ?? 0,
        durationMs,
      });
      done();
    };

    response.once('finish', finish);
    response.once('close', finish);
    next();
  };
}

function routeLabel(request: RouteAwareRequest): string {
  if (request.metricsRoute) {
    return request.metricsRoute;
  }
  const path = request.route?.path;
  if (!path) {
    return 'unmatched';
  }
  const joined = `${request.baseUrl ?? ''}${path}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 && joined.endsWith('/') ? joined.slice(0, -1) : joined;
}
