import { randomUUID } from 'node:crypto';

import { type ConnectionOptions, Queue } from 'bullmq';

import { runWithRequestContext } from '../../common/logging/request-context';

// PLAN P1 keeps one queue for parse/chunk/embed; P2 may split them.
export const INGEST_QUEUE_NAME = 'ingest';
export const INGEST_JOB_ATTEMPTS = 3;
export const INGEST_JOB_BACKOFF_MS = 1_000;

export interface IngestJobData {
  taskId: string;
  documentId: string;
  /** Upload request id; older jobs fall back to taskId. */
  requestId?: string;
}

export interface EnqueueIngestOptions {
  attempts?: number;
  backoffMs?: number;
  requestId?: string;
}

/** Runs the processor with the upload's request id, or the task id as fallback. */
export function runIngestJobContext<T>(data: IngestJobData, operation: () => T): T {
  return runWithRequestContext(
    { requestId: data.requestId ?? data.taskId, entryPoint: 'worker' },
    operation,
  );
}

export function createIngestQueue(
  connection: ConnectionOptions,
  name = INGEST_QUEUE_NAME,
): Queue<IngestJobData> {
  return new Queue<IngestJobData>(name, { connection });
}

/**
 * Adds one document-ingest job. The task id doubles as the BullMQ job id so
 * logs and queue inspection can be correlated without a second lookup.
 */
export async function enqueueIngestJob(
  queue: Queue<IngestJobData>,
  documentId: string,
  options: EnqueueIngestOptions = {},
): Promise<{ taskId: string }> {
  const taskId = randomUUID();
  await queue.add(
    'ingest-document',
    {
      taskId,
      documentId,
      ...(options.requestId ? { requestId: options.requestId } : {}),
    },
    {
      jobId: taskId,
      attempts: options.attempts ?? INGEST_JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: options.backoffMs ?? INGEST_JOB_BACKOFF_MS },
      removeOnComplete: 100,
      removeOnFail: 1_000,
    },
  );
  return { taskId };
}
