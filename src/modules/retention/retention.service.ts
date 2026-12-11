import { Inject, Injectable } from '@nestjs/common';

import { MetricsService } from '../../common/metrics/metrics.service';
import { AppConfigService } from '../../config/app-config.service';
import {
  RETENTION_REPOSITORY,
  type RetentionReport,
  type RetentionRepository,
} from './retention.repository';

export interface RetentionRunOptions {
  /** true counts eligible rows but deletes nothing (default). */
  dryRun?: boolean;
  now?: Date;
}

/**
 * Deletes data past its retention window in bounded batches. Messages are
 * pruned by their own timestamp, so a long-lived conversation keeps its recent
 * messages; old conversations left without any message are removed afterwards.
 * Defaults to a dry-run so a human can see the volume before enabling deletion.
 */
@Injectable()
export class RetentionService {
  constructor(
    @Inject(RETENTION_REPOSITORY) private readonly repository: RetentionRepository,
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
  ) {}

  async run(options: RetentionRunOptions = {}): Promise<RetentionReport> {
    const dryRun = options.dryRun ?? true;
    const now = options.now ?? new Date();
    const auditCutoff = this.daysAgo(now, this.config.auditRetentionDays);
    const messageCutoff = this.daysAgo(now, this.config.messageRetentionDays);

    const auditEligible = await this.repository.countAuditBefore(auditCutoff);
    const messagesEligible = await this.repository.countMessagesBefore(messageCutoff);

    if (dryRun) {
      return {
        dryRun: true,
        auditCutoff,
        messageCutoff,
        auditEligible,
        messagesEligible,
        auditDeleted: 0,
        messagesDeleted: 0,
        conversationsDeleted: 0,
      };
    }

    const auditDeleted = await this.deleteInBatches(
      () => this.repository.deleteAuditBatchBefore(auditCutoff, this.config.retentionBatchSize),
      auditEligible,
    );
    const messagesDeleted = await this.deleteInBatches(
      () => this.repository.deleteMessageBatchBefore(messageCutoff, this.config.retentionBatchSize),
      messagesEligible,
    );
    const conversationsDeleted = await this.deleteInBatches(
      () =>
        this.repository.deleteEmptyConversationsBefore(
          messageCutoff,
          this.config.retentionBatchSize,
        ),
      0,
    );

    if (auditDeleted > 0) {
      this.metrics.recordRetentionDeleted('audit_logs', auditDeleted);
    }
    if (messagesDeleted > 0) {
      this.metrics.recordRetentionDeleted('messages', messagesDeleted);
    }
    if (conversationsDeleted > 0) {
      this.metrics.recordRetentionDeleted('conversations', conversationsDeleted);
    }

    return {
      dryRun: false,
      auditCutoff,
      messageCutoff,
      auditEligible,
      messagesEligible,
      auditDeleted,
      messagesDeleted,
      conversationsDeleted,
    };
  }

  private daysAgo(now: Date, days: number): Date {
    return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  }

  private async deleteInBatches(
    deleteBatch: () => Promise<number>,
    expected: number,
  ): Promise<number> {
    let deleted = 0;
    // Bound the loop so a faulty repository cannot spin forever.
    const maxBatches = Math.max(10, Math.ceil(expected / this.config.retentionBatchSize) + 10);
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const count = await deleteBatch();
      deleted += count;
      if (count === 0) {
        break;
      }
    }
    return deleted;
  }
}
