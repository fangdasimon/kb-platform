import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { IngestQueueService } from './ingest-queue.service';

function createService() {
  const service = new IngestQueueService({
    redisUrl: 'redis://127.0.0.1:6379/0',
  } as AppConfigService);
  const close = vi.fn().mockRejectedValue(new Error('redis is down'));
  (service as unknown as { queue: { close: typeof close } }).queue = { close };
  return { service, close };
}

describe('IngestQueueService', () => {
  it('does not fail shutdown when the queue close rejects', async () => {
    const { service, close } = createService();

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('is a no-op when no queue was ever created', async () => {
    const service = new IngestQueueService({
      redisUrl: 'redis://127.0.0.1:6379/0',
    } as AppConfigService);

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});
