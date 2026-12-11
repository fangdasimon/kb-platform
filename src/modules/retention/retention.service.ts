import { Inject, Injectable } from '@nestjs/common';

import { MetricsService } from '../../common/metrics/metrics.service';
import { AppConfigService } from '../../config/app-config.service';
import type { RetentionReport, RetentionRepository } from './retention.repository';
import { RETENTION_REPOSITORY } from './retention.repository';

export interface RetentionRunOptions {
  /** true counts eligible rows but deletes nothing (default). */
  dryRun?: boolean;
  now?: Date;
}

/**
 * Deletes data past its retention window in bounded batches. Defaults to a
 * dry-run so a human can see the volume before enabling deletion.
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
    const auditCutoff = new Date(
      now.getTime() - this.config.auditRetentionDays * 24 * 60 * 60 * 1000,
    );
    const conversationCutoff = new Date(
      now.getTime() - this.config.conversationRetentionDays * 24 * 60 * 60 * 1000,
    );

    const auditEligible = await this.repository.countAuditBefore(auditCutoff);
    const conversationsEligible =
      await this.repository.countConversationsBefore(conversationCutoff);

    if (dryRun) {
      return {
        dryRun: true,
        auditCutoff,
        conversationCutoff,
        auditEligible,
        conversationsEligible,
        auditDeleted: 0,
        conversationsDeleted: 0,
      };
    }

    const auditDeleted = await this.deleteInBatches(
      () => this.repository.deleteAuditBatchBefore(auditCutoff, this.config.retentionBatchSize),
      auditEligible,
    );
    const conversationsDeleted = await this.deleteInBatches(
      () =>
        this.repository.deleteConversationBatchBefore(
          conversationCutoff,
          this.config.retentionBatchSize,
        ),
      conversationsEligible,
    );

    if (auditDeleted > 0) {
      this.metrics.recordRetentionDeleted('audit_logs', auditDeleted);
    }
    if (conversationsDeleted > 0) {
      this.metrics.recordRetentionDeleted('conversations', conversationsDeleted);
    }

    return {
      dryRun: false,
      auditCutoff,
      conversationCutoff,
      auditEligible,
      conversationsEligible,
      auditDeleted,
      conversationsDeleted,
    };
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
