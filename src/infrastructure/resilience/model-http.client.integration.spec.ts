import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { MetricsService } from '../../common/metrics/metrics.service';
import { ModelHttpClient } from './model-http.client';

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

function createClient(overrides: Partial<ConstructorParameters<typeof ModelHttpClient>[0]> = {}) {
  return new ModelHttpClient(
    {
      maxAttempts: 2,
      retryBaseMs: 5,
      retryMaxMs: 20,
      circuitFailureThreshold: 5,
      maxConcurrency: 10,
      queueTimeoutMs: 5_000,
      circuitCooldownMs: 1_000,
      ...overrides,
    },
    new MetricsService('kb-test'),
  );
}

describe('ModelHttpClient over real HTTP', () => {
  it('retries a real 429 and returns the retried response', async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      if (requests === 1) {
        response.statusCode = 429;
        response.setHeader('retry-after', '0');
        response.end('slow down');
        return;
      }
      response.statusCode = 200;
      response.end('ok');
    });
    const baseUrl = await listen(server);

    try {
      const client = createClient();
      const response = await client.request('chat', `${baseUrl}/chat`, {}, { timeoutMs: 2_000 });

      expect(response.status).toBe(200);
      expect(await response.text()).toBe('ok');
      expect(requests).toBe(2);
    } finally {
      await close(server);
    }
  });

  it('aborts a hung request instead of hanging the caller', async () => {
    const server = createServer(() => {
      // Intentionally never respond.
    });
    const baseUrl = await listen(server);

    try {
      const client = createClient({ maxAttempts: 1 });
      const startedAt = Date.now();
      const error = await client
        .request('embedding', `${baseUrl}/embeddings`, {}, { timeoutMs: 100 })
        .catch((failure: unknown) => failure);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).name).toMatch(/Timeout|Abort/);
      expect(Date.now() - startedAt).toBeLessThan(2_000);
    } finally {
      await close(server);
    }
  });
});
