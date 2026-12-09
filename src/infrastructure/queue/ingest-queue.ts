import { randomUUID } from 'node:crypto';

import { type ConnectionOptions, Queue } from 'bullmq';

// PLAN P1 keeps one queue for parse/chunk/embed; P2 may split them.
export const INGEST_QUEUE_NAME = 'ingest';
export const INGEST_JOB_ATTEMPTS = 3;
export const INGEST_JOB_BACKOFF_MS = 1_000;

export interface IngestJobData {
  taskId: string;
  documentId: string;
}

export interface EnqueueIngestOptions {
  attempts?: number;
  backoffMs?: number;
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
    { taskId, documentId },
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
