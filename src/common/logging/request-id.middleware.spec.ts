import { EventEmitter } from 'node:events';

import { describe, expect, it, vi } from 'vitest';

import type { RequestLogger } from './pino-logger';
import { currentEntryPoint, currentRequestId } from './request-context';
import { createRequestIdMiddleware, REQUEST_ID_HEADER } from './request-id.middleware';

interface FakeResponse extends EventEmitter {
  statusCode: number;
  headersSent: boolean;
  setHeader: (name: string, value: string) => void;
}

function createLogger(): { logger: RequestLogger; entries: () => Array<Record<string, unknown>> } {
  const lines: string[] = [];
  const write = (
    level: string,
    fields: Record<string, unknown>,
    message: string | undefined,
  ): void => {
    lines.push(JSON.stringify({ level, ...fields, msg: message }));
  };
  const logger: RequestLogger = {
    trace: (fields, message) => write('trace', fields, message),
    debug: (fields, message) => write('debug', fields, message),
    info: (fields, message) => write('info', fields, message),
    warn: (fields, message) => write('warn', fields, message),
    error: (fields, message) => write('error', fields, message),
    fatal: (fields, message) => write('fatal', fields, message),
  };
  return {
    logger,
    entries: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

function createResponse(): FakeResponse {
  const response = new EventEmitter() as FakeResponse;
  response.statusCode = 200;
  response.headersSent = false;
  response.setHeader = vi.fn();
  return response;
}

describe('request id middleware', () => {
  it('generates an id, exposes it downstream and echoes it in the response header', () => {
    const { logger, entries } = createLogger();
    const middleware = createRequestIdMiddleware({ logger });
    const req = { method: 'GET', originalUrl: '/health', headers: {} };
    const res = createResponse();
    let seenId: string | undefined;
    let seenEntryPoint: string | undefined;
    const next = vi.fn(() => {
      seenId = currentRequestId();
      seenEntryPoint = currentEntryPoint();
    });

    middleware(req, res, next);
    res.emit('finish');

    expect(next).toHaveBeenCalledTimes(1);
    expect(seenId).toMatch(/^[0-9a-f-]{36}$/);
    expect(seenEntryPoint).toBe('http');
    expect(res.setHeader).toHaveBeenCalledWith(REQUEST_ID_HEADER, seenId);
    const entry = entries().find((item) => item.event === 'http_request_completed');
    expect(entry).toMatchObject({
      level: 'info',
      requestId: seenId,
      entryPoint: 'http',
      method: 'GET',
      path: '/health',
      status: 200,
      aborted: false,
    });
    expect(typeof entry?.durationMs).toBe('number');
  });

  it('keeps a valid inbound request id and strips the query string from logs', () => {
    const { logger, entries } = createLogger();
    const middleware = createRequestIdMiddleware({ logger });
    const req = {
      method: 'POST',
      originalUrl: '/qa/stream?question=secret&unionId=someone',
      headers: { [REQUEST_ID_HEADER]: 'client-request-1234' },
    };
    const res = createResponse();

    middleware(req, res, () => undefined);
    res.statusCode = 429;
    res.emit('finish');

    expect(res.setHeader).toHaveBeenCalledWith(REQUEST_ID_HEADER, 'client-request-1234');
    const entry = entries().find((item) => item.event === 'http_request_completed');
    expect(entry).toMatchObject({
      requestId: 'client-request-1234',
      path: '/qa/stream',
      status: 429,
    });
    expect(JSON.stringify(entries())).not.toContain('secret');
    expect(JSON.stringify(entries())).not.toContain('someone');
  });

  it('replaces an unsafe inbound request id instead of logging it', () => {
    const { logger, entries } = createLogger();
    const middleware = createRequestIdMiddleware({ logger });
    const req = {
      method: 'GET',
      originalUrl: '/health',
      headers: { [REQUEST_ID_HEADER]: 'bad\nid' },
    };
    const res = createResponse();

    middleware(req, res, () => undefined);
    res.emit('finish');

    const entry = entries().find((item) => item.event === 'http_request_completed');
    expect(entry?.requestId).not.toBe('bad\nid');
    expect(entry?.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(entries())).not.toContain('bad\\nid');
  });

  it('logs once with aborted=true when the client disconnects before finish', () => {
    const { logger, entries } = createLogger();
    const middleware = createRequestIdMiddleware({ logger });
    const req = { method: 'GET', originalUrl: '/qa/stream/abc', headers: {} };
    const res = createResponse();

    middleware(req, res, () => undefined);
    res.emit('close');
    res.emit('finish');

    const completions = entries().filter((item) => item.event === 'http_request_completed');
    expect(completions).toHaveLength(1);
    expect(completions[0]).toMatchObject({ aborted: true, path: '/qa/stream/abc' });
  });
});
