import { Logger } from '@nestjs/common';
import { type ConnectionOptions, type Job, UnrecoverableError, Worker } from 'bullmq';

import { INGEST_QUEUE_NAME, type IngestJobData, runIngestJobContext } from './ingest-queue';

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
  log(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface IngestJobFailureContext {
  taskId: string;
  documentId: string;
  requestId: string;
  attempts: number;
}

export interface CreateIngestWorkerOptions {
  connection: ConnectionOptions;
  processor: IngestJobProcessor;
  queueName?: string;
  timeoutMs?: number;
  logger?: IngestWorkerLogger;
  /** Called once retries are exhausted, for error reporting (Sentry). */
  onFailure?: (error: unknown, context: IngestJobFailureContext) => void;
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
      const data = job.data;
      const { taskId, documentId } = data;
      const requestId = data.requestId ?? taskId;
      const attempt = job.attemptsMade + 1;
      logger.log(
        `ingest task started task_id=${taskId} document_id=${documentId} attempt=${attempt}`,
        { event: 'ingest_task_started', taskId, documentId, requestId, attempt },
      );

      try {
        await runIngestJobContext(data, () =>
          withJobTimeout(options.processor.process({ ...data, attempt }), timeoutMs, taskId),
        );
      } catch (error) {
        logger.error(
          `ingest task failed task_id=${taskId} document_id=${documentId} attempt=${attempt} error=${errorMessage(error)}`,
          {
            event: 'ingest_task_failed',
            taskId,
            documentId,
            requestId,
            attempt,
            error: errorMessage(error),
          },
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
    handleExhaustedJob(job, error, logger, options.onFailure);
  });

  return worker;
}

/** Emits one structured line and reports only for terminal failures. */
export function handleExhaustedJob(
  job: Pick<Job<IngestJobData>, 'data' | 'attemptsMade' | 'opts'>,
  error: unknown,
  logger: IngestWorkerLogger,
  onFailure?: (error: unknown, context: IngestJobFailureContext) => void,
): void {
  const maxAttempts = job.opts.attempts ?? 1;
  // Permanent errors skip the retry budget, so their first attempt is final.
  const terminal = job.attemptsMade >= maxAttempts || error instanceof UnrecoverableError;
  if (!terminal) {
    return;
  }

  const { taskId, documentId } = job.data;
  const requestId = job.data.requestId ?? taskId;
  const attempts = job.attemptsMade;
  logger.error(
    `ingest task exhausted task_id=${taskId} document_id=${documentId} attempts=${attempts} error=${errorMessage(error)}`,
    { event: 'ingest_task_exhausted', taskId, documentId, requestId, attempts },
  );
  onFailure?.(error, { taskId, documentId, requestId, attempts });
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
    log: (message, fields) => logger.log(formatMessage(message, fields)),
    error: (message, fields) => logger.error(formatMessage(message, fields)),
  };
}

function formatMessage(message: string, fields?: Record<string, unknown>): string {
  if (!fields) {
    return message;
  }
  const pairs = Object.entries(fields).map(([key, value]) => `${key}=${String(value)}`);
  return pairs.length > 0 ? `${message} ${pairs.join(' ')}` : message;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
