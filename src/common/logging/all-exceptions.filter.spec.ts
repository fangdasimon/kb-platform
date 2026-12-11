import {
  type ArgumentsHost,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { AllExceptionsFilter } from './all-exceptions.filter';
import type { ErrorReporter } from './error-reporter';
import type { RequestLogger } from './pino-logger';
import { runWithRequestContext } from './request-context';

interface FakeResponse {
  statusCode: number;
  headersSent: boolean;
  status: (code: number) => FakeResponse;
  json: (body: unknown) => void;
  end: () => void;
}

function createResponse(): FakeResponse {
  const response = {
    statusCode: 200,
    headersSent: false,
    json: vi.fn(),
    end: vi.fn(),
  } as unknown as FakeResponse;
  response.status = vi.fn((code: number) => {
    response.statusCode = code;
    return response;
  });
  return response;
}

function createHost(response: FakeResponse): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', originalUrl: '/documents?secret=1' }),
      getResponse: () => response,
      getNext: () => undefined,
    }),
  } as unknown as ArgumentsHost;
}

function createLogger(): { logger: RequestLogger; entries: () => Array<Record<string, unknown>> } {
  const entries: Array<Record<string, unknown>> = [];
  const write = (level: string, fields: Record<string, unknown>, message?: string): void => {
    entries.push({ level, ...fields, msg: message });
  };
  const logger: RequestLogger = {
    trace: (fields, message) => write('trace', fields, message),
    debug: (fields, message) => write('debug', fields, message),
    info: (fields, message) => write('info', fields, message),
    warn: (fields, message) => write('warn', fields, message),
    error: (fields, message) => write('error', fields, message),
    fatal: (fields, message) => write('fatal', fields, message),
  };
  return { logger, entries: () => entries };
}

function createReporter(): { reporter: ErrorReporter; capture: ReturnType<typeof vi.fn> } {
  const capture = vi.fn();
  return { reporter: { capture }, capture };
}

describe('AllExceptionsFilter', () => {
  it('returns a 500 envelope with requestId and reports the error', () => {
    const { logger, entries } = createLogger();
    const { reporter, capture } = createReporter();
    const filter = new AllExceptionsFilter(logger, reporter);
    const response = createResponse();
    const error = new Error('database is down');

    runWithRequestContext({ requestId: 'req-500', entryPoint: 'http' }, () => {
      filter.catch(error, createHost(response));
    });

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        requestId: 'req-500',
      },
    });
    expect(entries().find((entry) => entry.event === 'http_request_failed')).toMatchObject({
      level: 'error',
      requestId: 'req-500',
      status: 500,
      path: '/documents',
      err: { type: 'Error', message: 'database is down' },
    });
    expect(capture).toHaveBeenCalledWith(error, {
      requestId: 'req-500',
      entryPoint: 'http',
      tags: { status: '500' },
    });
  });

  it('preserves the existing error envelope and adds requestId', () => {
    const { logger } = createLogger();
    const { reporter } = createReporter();
    const filter = new AllExceptionsFilter(logger, reporter);
    const response = createResponse();

    runWithRequestContext({ requestId: 'req-400', entryPoint: 'http' }, () => {
      filter.catch(
        new BadRequestException({ error: { code: 'INVALID_BODY', message: 'bad input' } }),
        createHost(response),
      );
    });

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      error: { code: 'INVALID_BODY', message: 'bad input', requestId: 'req-400' },
    });
  });

  it('preserves contract fields such as document_id on a duplicate-upload 409', () => {
    const { logger } = createLogger();
    const { reporter } = createReporter();
    const filter = new AllExceptionsFilter(logger, reporter);
    const response = createResponse();

    runWithRequestContext({ requestId: 'req-409', entryPoint: 'http' }, () => {
      filter.catch(
        new ConflictException({
          error: {
            code: 'DUPLICATE',
            message: 'document already exists',
            document_id: 'doc-123',
          },
        }),
        createHost(response),
      );
    });

    expect(response.status).toHaveBeenCalledWith(409);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'DUPLICATE',
        message: 'document already exists',
        document_id: 'doc-123',
        requestId: 'req-409',
      },
    });
  });

  it('normalizes the default Nest 404 shape into the shared envelope', () => {
    const { logger } = createLogger();
    const { reporter } = createReporter();
    const filter = new AllExceptionsFilter(logger, reporter);
    const response = createResponse();

    runWithRequestContext({ requestId: 'req-404', entryPoint: 'http' }, () => {
      filter.catch(new NotFoundException('Cannot GET /nope'), createHost(response));
    });

    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith({
      error: { code: 'NOT_FOUND', message: 'Cannot GET /nope', requestId: 'req-404' },
    });
  });

  it('does not write a body after headers were sent but still reports a 500', () => {
    const { logger, entries } = createLogger();
    const { reporter, capture } = createReporter();
    const filter = new AllExceptionsFilter(logger, reporter);
    const response = createResponse();
    response.headersSent = true;
    const error = new Error('stream broke');

    runWithRequestContext({ requestId: 'req-sse', entryPoint: 'http' }, () => {
      filter.catch(error, createHost(response));
    });

    expect(response.json).not.toHaveBeenCalled();
    expect(response.end).toHaveBeenCalledTimes(1);
    expect(entries().some((entry) => entry.event === 'http_request_failed')).toBe(true);
    expect(capture).toHaveBeenCalledWith(error, expect.objectContaining({ requestId: 'req-sse' }));
  });
});
