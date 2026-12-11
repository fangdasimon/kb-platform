import { Inject, Injectable, Logger, type OnApplicationShutdown, Optional } from '@nestjs/common';

import type { ErrorReporter } from './logging/error-reporter';
import { ERROR_REPORTER } from './logging/logging.module';

@Injectable()
export class ShutdownService implements OnApplicationShutdown {
  private readonly logger = new Logger(ShutdownService.name);

  constructor(@Optional() @Inject(ERROR_REPORTER) private readonly reporter?: ErrorReporter) {}

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.log(signal ? `Shutdown complete (${signal})` : 'Shutdown complete');
    // Give Sentry a bounded chance to deliver buffered errors before exit.
    await this.reporter?.flush?.();
  }
}
