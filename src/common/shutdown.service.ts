import { Inject, Injectable, Logger, type OnApplicationShutdown, Optional } from '@nestjs/common';

import type { ErrorReporter } from './logging/error-reporter';
import { APP_LOGGER, ERROR_REPORTER } from './logging/logging.module';
import type { RequestLogger } from './logging/pino-logger';

const STDOUT_DRAIN_TIMEOUT_MS = 1_000;

function boundedDelay(timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    timer.unref?.();
  });
}

@Injectable()
export class ShutdownService implements OnApplicationShutdown {
  private readonly logger = new Logger(ShutdownService.name);

  constructor(
    @Optional() @Inject(ERROR_REPORTER) private readonly reporter?: ErrorReporter,
    @Optional() @Inject(APP_LOGGER) private readonly appLogger?: RequestLogger,
  ) {}

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.log(signal ? `Shutdown complete (${signal})` : 'Shutdown complete');
    // Nest re-raises the signal right after this hook resolves. Pino buffers
    // through sonic-boom and the stdout pipe, so flush both before exit or the
    // final line can be lost.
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
