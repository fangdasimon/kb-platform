import { writeSync } from 'node:fs';

import { Inject, Injectable, type OnApplicationShutdown, Optional } from '@nestjs/common';

import type { ErrorReporter } from './logging/error-reporter';
import { APP_LOGGER, ERROR_REPORTER } from './logging/logging.module';
import type { RequestLogger } from './logging/pino-logger';

const STDOUT_DRAIN_TIMEOUT_MS = 1_000;

@Injectable()
export class ShutdownService implements OnApplicationShutdown {
  constructor(
    @Optional() @Inject(ERROR_REPORTER) private readonly reporter?: ErrorReporter,
    @Optional() @Inject(APP_LOGGER) private readonly appLogger?: RequestLogger,
  ) {}

  async onApplicationShutdown(signal?: string): Promise<void> {
    writeShutdownLog(signal);

    // Pino buffers through sonic-boom; flush it before exit so earlier logs
    // (e.g. the last request) are not lost when Nest re-raises the signal.
    await Promise.race([
      this.appLogger?.flush?.() ?? Promise.resolve(),
      boundedDelay(STDOUT_DRAIN_TIMEOUT_MS),
    ]);
    await Promise.race([
      new Promise<void>((resolve) => process.stdout.write('', () => resolve())),
      boundedDelay(STDOUT_DRAIN_TIMEOUT_MS),
    ]);
    // Give Sentry a bounded chance to deliver buffered errors before exit.
    await this.reporter?.flush?.();
  }
}

/**
 * Exit-critical line. The signal is re-raised as soon as this hook resolves,
 * so write synchronously to fd 1 instead of relying on the async logger.
 */
function writeShutdownLog(signal?: string): void {
  const message = signal ? `Shutdown complete (${signal})` : 'Shutdown complete';
  const entry = {
    level: 30,
    time: new Date().toISOString(),
    service: process.env.SERVICE_NAME ?? 'kb-platform',
    env: process.env.NODE_ENV ?? 'unknown',
    event: 'shutdown_complete',
    signal: signal ?? null,
    msg: message,
  };
  try {
    writeSync(1, `${JSON.stringify(entry)}\n`);
  } catch {
    // stdout may already be closed; shutdown must still complete.
  }
}

function boundedDelay(timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    timer.unref?.();
  });
}
