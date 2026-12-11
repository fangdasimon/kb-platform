import { describe, expect, it, vi } from 'vitest';

import type { MetricsService } from '../../common/metrics/metrics.service';
import type { AppConfigService } from '../../config/app-config.service';
import type { RetentionRepository } from './retention.repository';
import { RetentionService } from './retention.service';

const NOW = new Date('2026-12-11T00:00:00.000Z');
const config = {
  auditRetentionDays: 365,
  conversationRetentionDays: 180,
  retentionBatchSize: 2,
} as unknown as AppConfigService;

function createService(counts = { audit: 3, conversations: 2 }) {
  const auditBatches = [...Array(counts.audit)].map(() => 1);
  const conversationBatches = [...Array(counts.conversations)].map(() => 1);
  const countAuditBefore = vi.fn().mockResolvedValue(counts.audit);
  const deleteAuditBatchBefore = vi.fn().mockImplementation(() => {
    const next = auditBatches.shift() ?? 0;
    return Promise.resolve(next);
  });
  const countConversationsBefore = vi.fn().mockResolvedValue(counts.conversations);
  const deleteConversationBatchBefore = vi.fn().mockImplementation(() => {
    const next = conversationBatches.shift() ?? 0;
    return Promise.resolve(next);
  });
  const repository: RetentionRepository = {
    countAuditBefore,
    deleteAuditBatchBefore,
    countConversationsBefore,
    deleteConversationBatchBefore,
  };
  const recordRetentionDeleted = vi.fn();
  const metrics = { recordRetentionDeleted } as unknown as MetricsService;
  return {
    service: new RetentionService(repository, config, metrics),
    countAuditBefore,
    deleteAuditBatchBefore,
    countConversationsBefore,
    deleteConversationBatchBefore,
    recordRetentionDeleted,
  };
}

describe('RetentionService', () => {
  it('defaults to a dry-run and deletes nothing', async () => {
    const {
      service,
      deleteAuditBatchBefore,
      deleteConversationBatchBefore,
      recordRetentionDeleted,
    } = createService();

    const report = await service.run({ now: NOW });

    expect(report).toMatchObject({
      dryRun: true,
      auditEligible: 3,
      conversationsEligible: 2,
      auditDeleted: 0,
      conversationsDeleted: 0,
    });
    expect(deleteAuditBatchBefore).not.toHaveBeenCalled();
    expect(deleteConversationBatchBefore).not.toHaveBeenCalled();
    expect(recordRetentionDeleted).not.toHaveBeenCalled();
  });

  it('computes cutoffs from the configured retention days', async () => {
    const { service, countAuditBefore, countConversationsBefore } = createService();

    const report = await service.run({ now: NOW });

    expect(countAuditBefore).toHaveBeenCalledWith(
      new Date(NOW.getTime() - 365 * 24 * 60 * 60 * 1000),
    );
    expect(countConversationsBefore).toHaveBeenCalledWith(
      new Date(NOW.getTime() - 180 * 24 * 60 * 60 * 1000),
    );
    expect(report.auditCutoff).toEqual(new Date(NOW.getTime() - 365 * 24 * 60 * 60 * 1000));
  });

  it('deletes in batches and records metrics when applied', async () => {
    const {
      service,
      deleteAuditBatchBefore,
      deleteConversationBatchBefore,
      recordRetentionDeleted,
    } = createService();

    const report = await service.run({ dryRun: false, now: NOW });

    expect(report).toMatchObject({
      dryRun: false,
      auditDeleted: 3,
      conversationsDeleted: 2,
    });
    expect(deleteAuditBatchBefore).toHaveBeenCalledTimes(4);
    expect(deleteConversationBatchBefore).toHaveBeenCalledTimes(3);
    expect(recordRetentionDeleted).toHaveBeenCalledWith('audit_logs', 3);
    expect(recordRetentionDeleted).toHaveBeenCalledWith('conversations', 2);
  });

  it('does not call delete when there is nothing eligible', async () => {
    const { service, deleteAuditBatchBefore, deleteConversationBatchBefore } = createService({
      audit: 0,
      conversations: 0,
    });

    const report = await service.run({ dryRun: false, now: NOW });

    expect(report.auditDeleted).toBe(0);
    expect(report.conversationsDeleted).toBe(0);
    expect(deleteAuditBatchBefore).toHaveBeenCalledTimes(1);
    expect(deleteConversationBatchBefore).toHaveBeenCalledTimes(1);
  });
});
