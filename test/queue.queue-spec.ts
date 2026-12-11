import { randomUUID } from 'node:crypto';

import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import {
  createIngestQueue,
  enqueueIngestJob,
  INGEST_JOB_ATTEMPTS,
} from '../src/infrastructure/queue/ingest-queue';
import {
  createIngestWorker,
  type IngestJobContext,
  type IngestJobProcessor,
  PermanentJobError,
} from '../src/infrastructure/queue/ingest-worker';
import { parseRedisUrl } from '../src/infrastructure/queue/redis-connection';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0';
const connection = parseRedisUrl(REDIS_URL);

describe('ingest queue', () => {
  it('retries a failing job three times, then marks it failed and logs task_id', async () => {
    const queueName = `ingest-test-${randomUUID()}`;
    const queue = createIngestQueue(connection, queueName);
    const logs: string[] = [];
    const process = vi.fn<(context: IngestJobContext) => Promise<void>>();
    process.mockRejectedValue(new Error('processor boom'));
    const processor: IngestJobProcessor = { process };
    const worker = createIngestWorker({
      connection,
      queueName,
      processor,
      timeoutMs: 5_000,
      logger: { log: (message) => logs.push(message), error: (message) => logs.push(message) },
    });

    try {
      const documentId = randomUUID();
      const { taskId } = await enqueueIngestJob(queue, documentId, { backoffMs: 10 });
      const job = await queue.getJob(taskId);
      expect(job).toBeDefined();

      await waitForState(job as Job, 'failed');
      const failedJob = await queue.getJob(taskId);

      expect(process).toHaveBeenCalledTimes(INGEST_JOB_ATTEMPTS);
      const attempts = process.mock.calls.map(([context]) => context.attempt);
      expect(attempts).toEqual([1, 2, 3]);
      expect(process.mock.calls.every(([context]) => context.taskId === taskId)).toBe(true);
      expect(logs.length).toBeGreaterThan(0);
      expect(logs.every((line) => line.includes(`task_id=${taskId}`))).toBe(true);
      expect(logs.some((line) => line.includes('failed'))).toBe(true);
      expect(failedJob?.failedReason).toContain('processor boom');
    } finally {
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it('logs worker errors without crashing', async () => {
    const queueName = `ingest-test-${randomUUID()}`;
    const logs: string[] = [];
    const worker = createIngestWorker({
      connection,
      queueName,
      processor: { process: vi.fn().mockResolvedValue(undefined) },
      timeoutMs: 5_000,
      logger: { log: () => undefined, error: (message) => logs.push(message) },
    });

    try {
      worker.emit('error', new Error('redis connection lost'));
      expect(logs.some((line) => line.includes('ingest worker error'))).toBe(true);
      expect(logs.some((line) => line.includes('redis connection lost'))).toBe(true);
    } finally {
      await worker.close();
    }
  });

  it('does not retry a permanent job error', async () => {
    const queueName = `ingest-test-${randomUUID()}`;
    const queue = createIngestQueue(connection, queueName);
    const process = vi.fn<(context: IngestJobContext) => Promise<void>>();
    process.mockRejectedValue(new PermanentJobError('page limit', 'TOO_MANY_PAGES'));
    const worker = createIngestWorker({
      connection,
      queueName,
      processor: { process },
      timeoutMs: 5_000,
      logger: { log: () => undefined, error: () => undefined },
    });

    try {
      const { taskId } = await enqueueIngestJob(queue, randomUUID(), { backoffMs: 10 });
      const job = await queue.getJob(taskId);
      await waitForState(job as Job, 'failed');
      const failedJob = await queue.getJob(taskId);

      expect(process).toHaveBeenCalledTimes(1);
      expect(failedJob?.attemptsMade).toBe(1);
      expect(failedJob?.failedReason).toContain('page limit');
    } finally {
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it('fails a job that exceeds the processing timeout', async () => {
    const queueName = `ingest-test-${randomUUID()}`;
    const queue = createIngestQueue(connection, queueName);
    const logs: string[] = [];
    const process = vi.fn<(context: IngestJobContext) => Promise<void>>();
    process.mockImplementation(() => new Promise<void>(() => undefined));
    const processor: IngestJobProcessor = { process };
    const worker = createIngestWorker({
      connection,
      queueName,
      processor,
      timeoutMs: 30,
      logger: { log: (message) => logs.push(message), error: (message) => logs.push(message) },
    });

    try {
      const { taskId } = await enqueueIngestJob(queue, randomUUID(), { backoffMs: 10 });
      const job = await queue.getJob(taskId);
      await waitForState(job as Job, 'failed');
      const failedJob = await queue.getJob(taskId);

      expect(failedJob?.failedReason).toContain('timed out');
      expect(process).toHaveBeenCalledTimes(INGEST_JOB_ATTEMPTS);
      expect(logs.some((line) => line.includes('timed out'))).toBe(true);
    } finally {
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it('does not report a terminal failure when a retry succeeds', async () => {
    const queueName = `ingest-test-${randomUUID()}`;
    const queue = createIngestQueue(connection, queueName);
    const onFailure = vi.fn();
    const process = vi.fn<(context: IngestJobContext) => Promise<void>>();
    process
      .mockRejectedValueOnce(new Error('transient gateway error'))
      .mockResolvedValue(undefined);
    const worker = createIngestWorker({
      connection,
      queueName,
      processor: { process },
      timeoutMs: 5_000,
      logger: { log: () => undefined, error: () => undefined },
      onFailure,
    });

    try {
      const { taskId } = await enqueueIngestJob(queue, randomUUID(), { backoffMs: 10 });
      const job = await queue.getJob(taskId);
      await waitForState(job as Job, 'completed');

      expect(process).toHaveBeenCalledTimes(2);
      // The runner records kb_ingest_documents_total{status="failed"} here, so
      // no onFailure means a transient retry that succeeded is not counted.
      expect(onFailure).not.toHaveBeenCalled();
    } finally {
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });
});

async function waitForState(job: Job, state: string, timeoutMs = 15_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if ((await job.getState()) === state) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`job did not reach state ${state} within ${timeoutMs}ms`);
}
