import type { RequestLogger } from './pino-logger';
import {
  isValidRequestId,
  newRequestId,
  REQUEST_ID_HEADER,
  runWithRequestContext,
} from './request-context';

export { REQUEST_ID_HEADER } from './request-context';

interface IncomingRequestLike {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface OutgoingResponseLike {
  statusCode?: number;
  setHeader: (name: string, value: string) => void;
  once: (event: 'finish' | 'close', listener: () => void) => unknown;
}

type NextFunction = (error?: unknown) => void;

export interface RequestIdMiddlewareOptions {
  logger: RequestLogger;
}

/**
 * Generates or accepts a request id, echoes it in `x-request-id`, and runs the
 * rest of the request inside the logging context. Completion logs carry status
 * and duration but never the query string, headers or body.
 */
export function createRequestIdMiddleware(
  options: RequestIdMiddlewareOptions,
): (request: IncomingRequestLike, response: OutgoingResponseLike, next: NextFunction) => void {
  return (request, response, next) => {
    const inbound = headerValue(request.headers[REQUEST_ID_HEADER]);
    const requestId = isValidRequestId(inbound) ? inbound : newRequestId();
    const path = requestPath(request);
    const method = request.method ?? 'UNKNOWN';
    const startedAt = process.hrtime.bigint();

    response.setHeader(REQUEST_ID_HEADER, requestId);

    let logged = false;
    const logCompletion = (aborted: boolean): void => {
      if (logged) {
        return;
      }
      logged = true;
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const status = response.statusCode ?? 0;
      options.logger.info(
        {
          event: 'http_request_completed',
          requestId,
          entryPoint: 'http',
          method,
          path,
          status,
          durationMs: Math.round(durationMs * 100) / 100,
          aborted,
        },
        `${method} ${path} ${status}`,
      );
    };

    response.once('finish', () => {
      logCompletion(false);
    });
    response.once('close', () => {
      logCompletion(true);
    });

    runWithRequestContext({ requestId, entryPoint: 'http' }, () => {
      next();
    });
  };
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function requestPath(request: IncomingRequestLike): string {
  const raw = request.originalUrl ?? request.url ?? '/';
  const path = raw.split('?')[0] ?? '/';
  return path.slice(0, 300);
}
