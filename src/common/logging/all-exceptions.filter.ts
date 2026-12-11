import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';

import type { ErrorReporter } from './error-reporter';
import type { RequestLogger } from './pino-logger';
import { currentRequestContext } from './request-context';

interface RequestLike {
  method?: string;
  originalUrl?: string;
  url?: string;
}

interface ResponseLike {
  headersSent?: boolean;
  status: (code: number) => { json: (body: unknown) => void };
  end: () => void;
}

/**
 * Last-resort error boundary: one envelope for every HTTP failure, the active
 * request id in the body, and Sentry only for server-side faults.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly logger: RequestLogger,
    private readonly reporter: ErrorReporter,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<RequestLike>();
    const response = http.getResponse<ResponseLike>();
    const context = currentRequestContext();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const { code, message, extra } = describeException(exception);
    const path = requestPath(request);

    const fields: Record<string, unknown> = {
      event: 'http_request_failed',
      status,
      path,
      code,
      method: request.method ?? 'UNKNOWN',
    };
    if (context) {
      fields.requestId = context.requestId;
      fields.entryPoint = context.entryPoint;
    }
    if (status >= 500) {
      fields.err = serializeError(exception);
    }

    const line = `${request.method ?? 'UNKNOWN'} ${path} failed with ${status}`;
    if (status >= 500) {
      this.logger.error(fields, line);
      this.reporter.capture(exception, {
        requestId: context?.requestId,
        entryPoint: context?.entryPoint,
        tags: { status: String(status) },
      });
    } else {
      this.logger.warn(fields, line);
    }

    if (response.headersSent) {
      response.end();
      return;
    }

    response.status(status).json({
      error: {
        // Preserve contract fields such as document_id from the original
        // HttpException envelope; requestId is added last and always ours.
        ...extra,
        code,
        message,
        requestId: context?.requestId ?? null,
      },
    });
  }
}

function describeException(exception: unknown): {
  code: string;
  message: string;
  extra: Record<string, unknown>;
} {
  if (!(exception instanceof HttpException)) {
    return { code: 'INTERNAL_ERROR', message: 'Internal server error', extra: {} };
  }

  const status = exception.getStatus();
  const response = exception.getResponse();
  if (typeof response === 'string') {
    return { code: codeFromStatus(status), message: response, extra: {} };
  }

  if (response !== null && typeof response === 'object') {
    const record = response as Record<string, unknown>;
    const nested = record.error;

    if (nested !== null && typeof nested === 'object') {
      const errorRecord = nested as Record<string, unknown>;
      return {
        code: typeof errorRecord.code === 'string' ? errorRecord.code : codeFromStatus(status),
        message: typeof errorRecord.message === 'string' ? errorRecord.message : exception.message,
        extra: withoutKeys(errorRecord, ['code', 'message', 'requestId']),
      };
    }

    const rawMessage = record.message;
    const message = Array.isArray(rawMessage)
      ? rawMessage.filter((item): item is string => typeof item === 'string').join(', ')
      : typeof rawMessage === 'string'
        ? rawMessage
        : exception.message;

    return {
      code: typeof nested === 'string' ? normalizeCode(nested) : codeFromStatus(status),
      message,
      extra: withoutKeys(record, ['statusCode', 'message', 'error', 'requestId']),
    };
  }

  return { code: codeFromStatus(status), message: exception.message, extra: {} };
}

function withoutKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!keys.includes(key)) {
      extra[key] = value;
    }
  }
  return extra;
}

function codeFromStatus(status: number): string {
  const codes: Record<number, string> = {
    400: 'BAD_REQUEST',
    401: 'UNAUTHORIZED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    405: 'METHOD_NOT_ALLOWED',
    409: 'CONFLICT',
    413: 'PAYLOAD_TOO_LARGE',
    415: 'UNSUPPORTED_MEDIA_TYPE',
    422: 'UNPROCESSABLE_ENTITY',
    429: 'RATE_LIMITED',
    500: 'INTERNAL_ERROR',
    503: 'SERVICE_UNAVAILABLE',
  };
  return codes[status] ?? `HTTP_${status}`;
}

function normalizeCode(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function requestPath(request: RequestLike): string {
  const raw = request.originalUrl ?? request.url ?? '/';
  return (raw.split('?')[0] ?? '/').slice(0, 300);
}

function serializeError(error: unknown): Record<string, unknown> | undefined {
  if (error instanceof Error) {
    return { type: error.name, message: error.message, stack: error.stack };
  }
  return undefined;
}
