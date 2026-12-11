import { describe, expect, it } from 'vitest';

import { NestPinoLogger } from './nest-pino.logger';
import { contentForLog, createPinoLogger, type LogDestination } from './pino-logger';
import { runWithRequestContext } from './request-context';

interface Capture {
  destination: LogDestination;
  raw: () => string;
  entries: () => Array<Record<string, unknown>>;
}

function createCapture(): Capture {
  let buffer = '';
  return {
    destination: {
      write: (chunk: string) => {
        buffer += chunk;
      },
    },
    raw: () => buffer,
    entries: () =>
      buffer
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

describe('pino logger', () => {
  it('writes structured JSON with service, environment and ISO time', () => {
    const capture = createCapture();
    const logger = createPinoLogger({
      service: 'kb-api',
      environment: 'test',
      level: 'debug',
      destination: capture.destination,
    });

    logger.info({ event: 'boot_completed' }, 'service started');

    const entry = capture.entries()[0];
    expect(entry).toMatchObject({
      level: 30,
      service: 'kb-api',
      env: 'test',
      event: 'boot_completed',
      msg: 'service started',
    });
    expect(entry?.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('adds requestId and entryPoint from the active request context', () => {
    const capture = createCapture();
    const logger = createPinoLogger({
      service: 'kb-worker',
      environment: 'test',
      level: 'debug',
      destination: capture.destination,
    });

    runWithRequestContext({ requestId: 'req-42', entryPoint: 'worker' }, () => {
      logger.info({ event: 'ingest_task_started' }, 'started');
    });

    expect(capture.entries()[0]).toMatchObject({
      requestId: 'req-42',
      entryPoint: 'worker',
    });
  });

  it('redacts credentials at known keys', () => {
    const capture = createCapture();
    const logger = createPinoLogger({
      service: 'kb-api',
      environment: 'test',
      level: 'debug',
      destination: capture.destination,
    });

    logger.info(
      {
        authorization: 'Bearer super-secret',
        nested: { password: 'hunter2', token: 'tok-123' },
      },
      'redaction check',
    );

    const raw = capture.raw();
    expect(raw).not.toContain('super-secret');
    expect(raw).not.toContain('hunter2');
    expect(raw).not.toContain('tok-123');
    expect(capture.entries()[0]).toMatchObject({
      authorization: '[REDACTED]',
      nested: { password: '[REDACTED]', token: '[REDACTED]' },
    });
  });
});

describe('contentForLog', () => {
  it('keeps only a hash and length unless full content logging is enabled', () => {
    const safe = contentForLog('年假有几天？', false);
    expect(safe).not.toHaveProperty('content');
    expect(safe.contentLength).toBe(6);
    expect(safe.contentHash).toMatch(/^[0-9a-f]{16}$/);

    const full = contentForLog('年假有几天？', true);
    expect(full).toMatchObject({ content: '年假有几天？', contentLength: 6 });
  });
});

describe('NestPinoLogger', () => {
  it('maps Nest log levels and keeps the context field', () => {
    const capture = createCapture();
    const logger = createPinoLogger({
      service: 'kb-api',
      environment: 'test',
      level: 'trace',
      destination: capture.destination,
    });
    const nest = new NestPinoLogger(logger);

    nest.verbose('verbose line', 'Worker');
    nest.debug('debug line', 'Worker');
    nest.log('info line', 'Worker');
    nest.warn('warn line', 'Worker');
    nest.error('error line', 'Worker');
    nest.fatal('fatal line', 'Worker');

    expect(capture.entries().map((entry) => entry.level)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(capture.entries().map((entry) => entry.context)).toEqual([
      'Worker',
      'Worker',
      'Worker',
      'Worker',
      'Worker',
      'Worker',
    ]);
  });

  it('serializes an error stack and merges structured message objects', () => {
    const capture = createCapture();
    const logger = createPinoLogger({
      service: 'kb-api',
      environment: 'test',
      level: 'trace',
      destination: capture.destination,
    });
    const nest = new NestPinoLogger(logger);

    nest.error('boom', 'Error: boom\n    at test', 'QaService');
    nest.log({ event: 'qa_answer_completed', outcome: 'answered' }, 'QaService');

    const [errorEntry, eventEntry] = capture.entries();
    expect(errorEntry).toMatchObject({
      level: 50,
      msg: 'boom',
      context: 'QaService',
      err: { type: 'Error', message: 'boom', stack: expect.stringContaining('at test') },
    });
    expect(eventEntry).toMatchObject({
      level: 30,
      context: 'QaService',
      event: 'qa_answer_completed',
      outcome: 'answered',
    });
  });

  it('includes the active request id on Nest logger output', () => {
    const capture = createCapture();
    const logger = createPinoLogger({
      service: 'kb-api',
      environment: 'test',
      level: 'trace',
      destination: capture.destination,
    });
    const nest = new NestPinoLogger(logger);

    runWithRequestContext({ requestId: 'req-nest', entryPoint: 'http' }, () => {
      nest.log('inside a request');
    });

    expect(capture.entries()[0]).toMatchObject({
      requestId: 'req-nest',
      entryPoint: 'http',
      msg: 'inside a request',
    });
  });
});
