import type { Job, Queue } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { currentEntryPoint, currentRequestId } from '../../common/logging/request-context';
import { enqueueIngestJob, type IngestJobData, runIngestJobContext } from './ingest-queue';
import { handleExhaustedJob, PermanentJobError } from './ingest-worker';

describe('ingest job request context', () => {
  it('runs the job under the upload request id', () => {
    const data: IngestJobData = {
      taskId: 'task-1',
      documentId: 'doc-1',
      requestId: 'req-upload-1',
    };

    const seen = runIngestJobContext(data, () => ({
      requestId: currentRequestId(),
      entryPoint: currentEntryPoint(),
    }));

    expect(seen).toEqual({ requestId: 'req-upload-1', entryPoint: 'worker' });
  });

  it('falls back to the task id for jobs enqueued before request ids existed', () => {
    const seen = runIngestJobContext({ taskId: 'task-2', documentId: 'doc-2' }, () =>
      currentRequestId(),
    );

    expect(seen).toBe('task-2');
  });

  it('copies the HTTP request id into the queued job data', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const queue = { add } as unknown as Queue<IngestJobData>;

    await enqueueIngestJob(queue, 'doc-3', { requestId: 'req-http-1' });

    expect(add).toHaveBeenCalledWith(
      'ingest-document',
      {
        taskId: expect.any(String),
        documentId: 'doc-3',
        requestId: 'req-http-1',
      },
      expect.objectContaining({ jobId: expect.any(String) }),
    );
  });
});

describe('handleExhaustedJob', () => {
  const logger = () => {
    const entries: Array<{ message: string; fields?: Record<string, unknown> }> = [];
    return {
      entries,
      log: (message: string, fields?: Record<string, unknown>) => entries.push({ message, fields }),
      error: (message: string, fields?: Record<string, unknown>) =>
        entries.push({ message, fields }),
    };
  };

  function failedJob(attemptsMade: number, attempts = 3): Job<IngestJobData> {
    return {
      data: { taskId: 'task-3', documentId: 'doc-3', requestId: 'req-3' },
      attemptsMade,
      opts: { attempts },
    } as Job<IngestJobData>;
  }

  it('does not report an error before the last attempt', () => {
    const log = logger();
    const onFailure = vi.fn();

    handleExhaustedJob(failedJob(1), new Error('boom'), log, onFailure);

    expect(log.entries).toHaveLength(0);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('logs structured fields and reports the error once retries are exhausted', () => {
    const log = logger();
    const onFailure = vi.fn();
    const error = new Error('boom');

    handleExhaustedJob(failedJob(3), error, log, onFailure);

    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]).toMatchObject({
      fields: {
        event: 'ingest_task_exhausted',
        taskId: 'task-3',
        documentId: 'doc-3',
        requestId: 'req-3',
        attempts: 3,
      },
    });
    expect(onFailure).toHaveBeenCalledWith(error, {
      taskId: 'task-3',
      documentId: 'doc-3',
      requestId: 'req-3',
      attempts: 3,
    });
  });

  it('reports a permanent error on its first attempt as a terminal failure', () => {
    const log = logger();
    const onFailure = vi.fn();
    const error = new PermanentJobError('bad document', 'PARSE_FAILED');

    handleExhaustedJob(failedJob(1), error, log, onFailure);

    expect(log.entries).toHaveLength(1);
    expect(onFailure).toHaveBeenCalledTimes(1);
  });
});
