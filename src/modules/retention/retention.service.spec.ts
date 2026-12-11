import { describe, expect, it, vi } from 'vitest';

import type { MetricsService } from '../../common/metrics/metrics.service';
import type { AppConfigService } from '../../config/app-config.service';
import type { RetentionRepository } from './retention.repository';
import { RetentionService } from './retention.service';

const NOW = new Date('2026-12-11T00:00:00.000Z');
const config = {
  auditRetentionDays: 365,
  messageRetentionDays: 180,
  retentionBatchSize: 2,
} as unknown as AppConfigService;

function createService(counts = { audit: 3, messages: 2, emptyConversations: 2 }) {
  const auditBatches = [...Array(counts.audit)].map(() => 1);
  const messageBatches = [...Array(counts.messages)].map(() => 1);
  const conversationBatches = [...Array(counts.emptyConversations)].map(() => 1);
  const countAuditBefore = vi.fn().mockResolvedValue(counts.audit);
  const deleteAuditBatchBefore = vi.fn().mockImplementation(() => {
    const next = auditBatches.shift() ?? 0;
    return Promise.resolve(next);
  });
  const countMessagesBefore = vi.fn().mockResolvedValue(counts.messages);
  const deleteMessageBatchBefore = vi.fn().mockImplementation(() => {
    const next = messageBatches.shift() ?? 0;
    return Promise.resolve(next);
  });
  const deleteEmptyConversationsBefore = vi.fn().mockImplementation(() => {
    const next = conversationBatches.shift() ?? 0;
    return Promise.resolve(next);
  });
  const repository: RetentionRepository = {
    countAuditBefore,
    deleteAuditBatchBefore,
    countMessagesBefore,
    deleteMessageBatchBefore,
    deleteEmptyConversationsBefore,
  };
  const recordRetentionDeleted = vi.fn();
  const metrics = { recordRetentionDeleted } as unknown as MetricsService;
  return {
    service: new RetentionService(repository, config, metrics),
    countAuditBefore,
    deleteAuditBatchBefore,
    countMessagesBefore,
    deleteMessageBatchBefore,
    deleteEmptyConversationsBefore,
    recordRetentionDeleted,
  };
}

describe('RetentionService', () => {
  it('defaults to a dry-run and deletes nothing', async () => {
    const {
      service,
      deleteAuditBatchBefore,
      deleteMessageBatchBefore,
      deleteEmptyConversationsBefore,
      recordRetentionDeleted,
    } = createService();

    const report = await service.run({ now: NOW });

    expect(report).toMatchObject({
      dryRun: true,
      auditEligible: 3,
      messagesEligible: 2,
      auditDeleted: 0,
      messagesDeleted: 0,
      conversationsDeleted: 0,
    });
    expect(deleteAuditBatchBefore).not.toHaveBeenCalled();
    expect(deleteMessageBatchBefore).not.toHaveBeenCalled();
    expect(deleteEmptyConversationsBefore).not.toHaveBeenCalled();
    expect(recordRetentionDeleted).not.toHaveBeenCalled();
  });

  it('computes message-level cutoffs from the configured retention days', async () => {
    const { service, countAuditBefore, countMessagesBefore } = createService();

    const report = await service.run({ now: NOW });

    expect(countAuditBefore).toHaveBeenCalledWith(
      new Date(NOW.getTime() - 365 * 24 * 60 * 60 * 1000),
    );
    expect(countMessagesBefore).toHaveBeenCalledWith(
      new Date(NOW.getTime() - 180 * 24 * 60 * 60 * 1000),
    );
    expect(report.auditCutoff).toEqual(new Date(NOW.getTime() - 365 * 24 * 60 * 60 * 1000));
    expect(report.messageCutoff).toEqual(new Date(NOW.getTime() - 180 * 24 * 60 * 60 * 1000));
  });

  it('deletes messages by timestamp, then removes empty old conversations', async () => {
    const {
      service,
      deleteAuditBatchBefore,
      deleteMessageBatchBefore,
      deleteEmptyConversationsBefore,
      recordRetentionDeleted,
    } = createService();

    const report = await service.run({ dryRun: false, now: NOW });

    expect(report).toMatchObject({
      dryRun: false,
      auditDeleted: 3,
      messagesDeleted: 2,
      conversationsDeleted: 2,
    });
    expect(deleteAuditBatchBefore).toHaveBeenCalledTimes(4);
    expect(deleteMessageBatchBefore).toHaveBeenCalledTimes(3);
    expect(deleteEmptyConversationsBefore).toHaveBeenCalledTimes(3);
    expect(recordRetentionDeleted).toHaveBeenCalledWith('audit_logs', 3);
    expect(recordRetentionDeleted).toHaveBeenCalledWith('messages', 2);
    expect(recordRetentionDeleted).toHaveBeenCalledWith('conversations', 2);
  });

  it('does not call delete when there is nothing eligible', async () => {
    const { service, deleteAuditBatchBefore, deleteMessageBatchBefore } = createService({
      audit: 0,
      messages: 0,
      emptyConversations: 0,
    });

    const report = await service.run({ dryRun: false, now: NOW });

    expect(report.auditDeleted).toBe(0);
    expect(report.messagesDeleted).toBe(0);
    expect(deleteAuditBatchBefore).toHaveBeenCalledTimes(1);
    expect(deleteMessageBatchBefore).toHaveBeenCalledTimes(1);
  });
});
