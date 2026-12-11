import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { RetentionService } from './retention.service';

/**
 * Worker-side daily retention job. Disabled by default; when enabled it runs
 * once at startup and then on the configured interval.
 */
@Injectable()
export class RetentionRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RetentionRunner.name);
  private timer?: NodeJS.Timeout;
  private inFlight?: Promise<void>;

  constructor(
    private readonly config: AppConfigService,
    private readonly retention: RetentionService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.retentionCleanupEnabled) {
      this.logger.log(
        { event: 'retention_cleanup_disabled', auditDays: this.config.auditRetentionDays },
        'retention cleanup is disabled',
      );
      return;
    }

    const run = (): void => {
      this.inFlight = this.retention
        .run({ dryRun: false })
        .then((report) => {
          this.logger.log(
            {
              event: 'retention_cleanup_completed',
              auditDeleted: report.auditDeleted,
              messagesDeleted: report.messagesDeleted,
              conversationsDeleted: report.conversationsDeleted,
            },
            'retention cleanup completed',
          );
        })
        .catch((error: unknown) => {
          this.logger.error(
            {
              event: 'retention_cleanup_failed',
              error: error instanceof Error ? error.message : String(error),
            },
            'retention cleanup failed',
          );
        });
    };

    this.timer = setInterval(run, this.config.retentionCleanupIntervalMs);
    this.timer.unref?.();
    run();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    await this.inFlight;
  }
}
