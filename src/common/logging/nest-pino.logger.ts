import type { LoggerService } from '@nestjs/common';

import type { RequestLogger } from './pino-logger';

type PinoLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

/**
 * Bridges Nest's Logger to pino so every existing `new Logger(...)` call emits
 * JSON with context and the active request id instead of console text.
 */
export class NestPinoLogger implements LoggerService {
  constructor(private readonly logger: RequestLogger) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write('trace', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write('fatal', message, optionalParams);
  }

  private write(level: PinoLevel, message: unknown, optionalParams: unknown[]): void {
    const { stack, context } = splitOptionalParams(optionalParams);
    const fields: Record<string, unknown> = {};
    if (context) {
      fields.context = context;
    }

    if (message instanceof Error) {
      fields.err = message;
      this.logger[level](fields, message.message);
      return;
    }

    if (message !== null && typeof message === 'object') {
      Object.assign(fields, message as Record<string, unknown>);
      this.logger[level](fields);
      return;
    }

    const text = String(message);
    if (stack) {
      const error = new Error(text);
      error.stack = stack;
      fields.err = error;
    }
    this.logger[level](fields, text);
  }
}

function splitOptionalParams(params: unknown[]): { stack?: string; context?: string } {
  const strings = params.filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  if (strings.length === 0) {
    return {};
  }
  if (strings.length >= 2) {
    const first = strings[0];
    const last = strings[strings.length - 1];
    return first && last ? { stack: first, context: last } : {};
  }

  const only = strings[0];
  if (!only) {
    return {};
  }
  // Nest passes an error stack as the first optional param and a class name as
  // the last; one bare string is a stack when it looks like one, otherwise a
  // context only for class-name-shaped values (never a sentence).
  if (only.includes('\n') || /^[A-Za-z]*Error\b/.test(only)) {
    return { stack: only };
  }
  return /^[A-Za-z][A-Za-z0-9_.-]{0,60}$/.test(only) ? { context: only } : {};
}
