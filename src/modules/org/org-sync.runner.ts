import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { OrgSyncService } from './org-sync.service';

/**
 * Worker-side scheduler. A full reconcile runs at startup and on the slow
 * interval; lightweight incremental syncs run on the fast interval so a job
 * change is visible well inside the SPEC UC-4 five-minute window.
 */
@Injectable()
export class OrgSyncRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OrgSyncRunner.name);
  private incrementalTimer?: NodeJS.Timeout;
  private fullTimer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    private readonly config: AppConfigService,
    private readonly sync: OrgSyncService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.orgSyncEnabled) {
      this.logger.log('organisation sync is disabled');
      return;
    }

    void this.run('reconcile');
    this.incrementalTimer = setInterval(
      () => void this.run('incremental'),
      this.config.orgSyncIntervalMs,
    );
    this.fullTimer = setInterval(
      () => void this.run('reconcile'),
      this.config.orgFullSyncIntervalMs,
    );
    this.incrementalTimer.unref();
    this.fullTimer.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.incrementalTimer) {
      clearInterval(this.incrementalTimer);
    }
    if (this.fullTimer) {
      clearInterval(this.fullTimer);
    }
    await this.running?.catch(() => undefined);
  }

  private run(mode: 'incremental' | 'reconcile'): Promise<void> {
    if (this.running) {
      return this.running;
    }

    const task =
      mode === 'incremental'
        ? this.sync.incrementalSync().then((report) => {
            if (report.mode === 'full') {
              this.logger.log(
                `organisation sync escalated to full (${report.reason ?? 'unknown'}), ` +
                  `${report.employees} employees`,
              );
            }
          })
        : this.sync.reconcile().then((report) => {
            if (report.drifted) {
              this.logger.warn(`organisation reconcile repaired ${report.drifts.length} drift(s)`);
            }
          });

    this.running = task
      .catch((error: unknown) => {
        this.logger.error(`organisation ${mode} failed: ${errorMessage(error)}`);
      })
      .finally(() => {
        this.running = undefined;
      });

    return this.running;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
