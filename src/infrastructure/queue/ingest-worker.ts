import { Logger } from '@nestjs/common';
import { type ConnectionOptions, UnrecoverableError, Worker } from 'bullmq';

import { INGEST_QUEUE_NAME, type IngestJobData } from './ingest-queue';

export const INGEST_JOB_PROCESSOR = Symbol('INGEST_JOB_PROCESSOR');
export const DEFAULT_INGEST_JOB_TIMEOUT_MS = 120_000;

/** Errors that must not be retried (limits, validation, missing documents). */
export class PermanentJobError extends UnrecoverableError {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export interface IngestJobContext extends IngestJobData {
  attempt: number;
}

export interface IngestJobProcessor {
  process(context: IngestJobContext): Promise<void>;
}

export interface IngestWorkerLogger {
  log(message: string): void;
  error(message: string): void;
}

export interface CreateIngestWorkerOptions {
  connection: ConnectionOptions;
  processor: IngestJobProcessor;
  queueName?: string;
  timeoutMs?: number;
  logger?: IngestWorkerLogger;
}

/**
 * Builds the ingest worker. Every attempt logs its task id; a processor error
 * or timeout is rethrown so BullMQ applies the queue's retry policy.
 */
export function createIngestWorker(options: CreateIngestWorkerOptions): Worker<IngestJobData> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_INGEST_JOB_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('ingest job timeout must be a positive integer');
  }

  const logger = options.logger ?? createNestLogger();
  const worker = new Worker<IngestJobData>(
    options.queueName ?? INGEST_QUEUE_NAME,
    async (job) => {
      const { taskId, documentId } = job.data;
      const attempt = job.attemptsMade + 1;
      logger.log(
        `ingest task started task_id=${taskId} document_id=${documentId} attempt=${attempt}`,
      );

      try {
        await withJobTimeout(
          options.processor.process({ taskId, documentId, attempt }),
          timeoutMs,
          taskId,
        );
      } catch (error) {
        logger.error(
          `ingest task failed task_id=${taskId} document_id=${documentId} attempt=${attempt} error=${errorMessage(error)}`,
        );
        throw error;
      }
    },
    { connection: options.connection, concurrency: 1 },
  );

  worker.on('error', (error) => {
    logger.error(`ingest worker error error=${errorMessage(error)}`);
  });

  worker.on('failed', (job, error) => {
    if (!job) {
      return;
    }
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade >= maxAttempts) {
      logger.error(
        `ingest task exhausted task_id=${job.data.taskId} document_id=${job.data.documentId} attempts=${job.attemptsMade} error=${errorMessage(error)}`,
      );
    }
  });

  return worker;
}

export async function withJobTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  taskId: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`ingest task timed out task_id=${taskId} after ${timeoutMs}ms`)),
      timeoutMs,
    );
    timer.unref?.();
  });

  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function createNestLogger(): IngestWorkerLogger {
  const logger = new Logger('IngestWorker');
  return {
    log: (message) => logger.log(message),
    error: (message) => logger.error(message),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
