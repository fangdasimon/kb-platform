import { createHash } from 'node:crypto';

import { pino } from 'pino';

import { currentRequestContext } from './request-context';

export interface LogDestination {
  write(chunk: string): void;
}

export type LogMethod = (fields: Record<string, unknown>, message?: string) => void;

/** The structured surface used by application code and infrastructure logs. */
export interface RequestLogger {
  trace: LogMethod;
  debug: LogMethod;
  info: LogMethod;
  warn: LogMethod;
  error: LogMethod;
  fatal: LogMethod;
  /** Flushes the async pino destination (sonic-boom) before process exit. */
  flush?: () => Promise<void>;
}

export interface CreateLoggerOptions {
  service: string;
  environment: string;
  level: string;
  release?: string;
  destination?: LogDestination;
}

const REDACTED_PATHS = [
  'authorization',
  'apiKey',
  'api_key',
  'password',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  '*.authorization',
  '*.apiKey',
  '*.api_key',
  '*.password',
  '*.secret',
  '*.token',
];

/**
 * JSON-lines logger. Every line carries service/env plus the active request
 * context, so one request id spans HTTP, Feishu and worker logs.
 */
export function createPinoLogger(options: CreateLoggerOptions): RequestLogger {
  const base: Record<string, unknown> = { service: options.service, env: options.environment };
  if (options.release) {
    base.release = options.release;
  }

  const logger = pino(
    {
      level: options.level,
      base,
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
      mixin: () => {
        const context = currentRequestContext();
        return context === undefined
          ? {}
          : { requestId: context.requestId, entryPoint: context.entryPoint };
      },
    },
    options.destination,
  );

  return {
    trace: (fields, message) => logger.trace(fields, message),
    debug: (fields, message) => logger.debug(fields, message),
    info: (fields, message) => logger.info(fields, message),
    warn: (fields, message) => logger.warn(fields, message),
    error: (fields, message) => logger.error(fields, message),
    fatal: (fields, message) => logger.fatal(fields, message),
    flush: () =>
      new Promise<void>((resolve) => {
        logger.flush(() => resolve());
      }),
  };
}

export interface LoggableContent {
  content?: string;
  contentLength: number;
  contentHash?: string;
}

/**
 * Logs may carry a question/answer only when LOG_FULL_CONTENT is explicitly
 * enabled (local debugging). Production records a hash and length (SPEC §6).
 */
export function contentForLog(text: string, fullContent: boolean): LoggableContent {
  if (fullContent) {
    return { content: text, contentLength: text.length };
  }
  return {
    contentLength: text.length,
    contentHash: createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16),
  };
}
