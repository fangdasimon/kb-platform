import { Inject, Injectable, Logger, type OnApplicationShutdown, Optional } from '@nestjs/common';

import type { ErrorReporter } from './logging/error-reporter';
import { ERROR_REPORTER } from './logging/logging.module';

const STDOUT_DRAIN_TIMEOUT_MS = 1_000;

@Injectable()
export class ShutdownService implements OnApplicationShutdown {
  private readonly logger = new Logger(ShutdownService.name);

  constructor(@Optional() @Inject(ERROR_REPORTER) private readonly reporter?: ErrorReporter) {}

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.log(signal ? `Shutdown complete (${signal})` : 'Shutdown complete');
    // Nest re-raises the signal right after this hook resolves. Pino writes to
    // the stdout pipe asynchronously, so without this drain the final line can
    // be lost when the process terminates immediately.
    await Promise.race([
      new Promise<void>((resolve) => process.stdout.write('', () => resolve())),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, STDOUT_DRAIN_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
    // Give Sentry a bounded chance to deliver buffered errors before exit.
    await this.reporter?.flush?.();
  }
}
