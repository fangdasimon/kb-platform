import { describe, expect, it, vi } from 'vitest';

import { MetricsService } from '../../common/metrics/metrics.service';
import { CircuitOpenError } from './circuit-breaker';
import { ModelHttpClient, ModelHttpError } from './model-http.client';

function ok(body = 'ok'): Response {
  return new Response(body, { status: 200 });
}

function status(code: number, headers: Record<string, string> = {}): Response {
  return new Response('upstream error', { status: code, headers });
}

function createClient(overrides: Partial<ConstructorParameters<typeof ModelHttpClient>[0]> = {}): {
  client: ModelHttpClient;
  fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;
  sleep: ReturnType<typeof vi.fn>;
  metrics: MetricsService;
  clock: { now: () => number; advance: (ms: number) => void };
} {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const sleep = vi.fn().mockResolvedValue(undefined);
  let current = 1_000;
  const clock = {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
  const metrics = new MetricsService('kb-test');
  const client = new ModelHttpClient(
    {
      maxAttempts: 3,
      retryBaseMs: 10,
      retryMaxMs: 100,
      circuitFailureThreshold: 5,
      maxConcurrency: 10,
      queueTimeoutMs: 5_000,
      circuitCooldownMs: 5_000,
      fetchImpl: fetchMock as unknown as typeof fetch,
      sleep,
      now: clock.now,
      ...overrides,
    },
    metrics,
  );
  return { client, fetchMock, sleep, metrics, clock };
}

describe('ModelHttpClient', () => {
  it('retries a 429 using Retry-After and then succeeds', async () => {
    const { client, fetchMock, sleep, metrics } = createClient({ retryMaxMs: 5_000 });
    fetchMock
      .mockResolvedValueOnce(status(429, { 'retry-after': '1' }))
      .mockResolvedValueOnce(ok());

    const response = await client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1_000);
    const text = await metrics.render();
    expect(text).toMatch(/kb_model_retries_total\{[^}]*endpoint="chat"[^}]*\} 1/);
    expect(text).toMatch(
      /kb_model_requests_total\{[^}]*endpoint="chat"[^}]*result="success"[^}]*\} 1/,
    );
  });

  it('does not retry a 400 and does not count it as a breaker failure', async () => {
    const { client, fetchMock, metrics } = createClient({
      maxAttempts: 3,
      circuitFailureThreshold: 1,
    });
    fetchMock.mockResolvedValue(status(400));

    await expect(
      client.request('embedding', 'http://model/v1/embeddings', {}, { timeoutMs: 1_000 }),
    ).rejects.toBeInstanceOf(ModelHttpError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getCircuitState('embedding')).toBe('closed');
    const text = await metrics.render();
    expect(text).toMatch(
      /kb_model_requests_total\{[^}]*endpoint="embedding"[^}]*result="error"[^}]*\} 1/,
    );
  });

  it('opens the breaker after repeated retryable failures and fails fast', async () => {
    const { client, fetchMock, clock } = createClient({
      maxAttempts: 1,
      circuitFailureThreshold: 2,
      circuitCooldownMs: 5_000,
    });
    fetchMock.mockResolvedValue(status(503));

    await expect(
      client.request('rerank', 'http://model/v1/rerank', {}, { timeoutMs: 1_000 }),
    ).rejects.toBeInstanceOf(ModelHttpError);
    await expect(
      client.request('rerank', 'http://model/v1/rerank', {}, { timeoutMs: 1_000 }),
    ).rejects.toBeInstanceOf(ModelHttpError);
    expect(client.getCircuitState('rerank')).toBe('open');

    await expect(
      client.request('rerank', 'http://model/v1/rerank', {}, { timeoutMs: 1_000 }),
    ).rejects.toBeInstanceOf(CircuitOpenError);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    clock.advance(5_000);
    fetchMock.mockResolvedValueOnce(ok());
    await expect(
      client.request('rerank', 'http://model/v1/rerank', {}, { timeoutMs: 1_000 }),
    ).resolves.toBeInstanceOf(Response);
    expect(client.getCircuitState('rerank')).toBe('closed');
  });

  it('retries timeouts and network errors', async () => {
    const { client, fetchMock } = createClient();
    fetchMock
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(ok());

    const response = await client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not open the breaker for 429 quota pressure', async () => {
    const { client, fetchMock } = createClient({
      maxAttempts: 1,
      circuitFailureThreshold: 1,
    });
    fetchMock.mockResolvedValue(status(429));

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(
        client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 }),
      ).rejects.toThrow(/status 429/);
    }

    expect(client.getCircuitState('chat')).toBe('closed');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('caps attempts and reports the final error', async () => {
    const { client, fetchMock } = createClient({ maxAttempts: 2, retryBaseMs: 0 });
    fetchMock.mockResolvedValue(status(500));

    await expect(
      client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 }),
    ).rejects.toThrow(/status 500/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('honours a per-request attempt cap', async () => {
    const { client, fetchMock } = createClient({ maxAttempts: 3 });
    fetchMock.mockResolvedValue(status(503));

    await expect(
      client.request('rerank', 'http://model/v1/rerank', {}, { timeoutMs: 1_000, maxAttempts: 1 }),
    ).rejects.toThrow(/status 503/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('queues calls above the per-endpoint concurrency limit', async () => {
    const { client, fetchMock } = createClient({ maxConcurrency: 1 });
    let active = 0;
    let maxActive = 0;
    fetchMock.mockImplementation(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      return ok();
    });

    await Promise.all([
      client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 }),
      client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 }),
    ]);

    expect(maxActive).toBe(1);
  });

  it('fails fast when the queue wait exceeds its limit', async () => {
    const { client, fetchMock, metrics } = createClient({
      maxConcurrency: 1,
      queueTimeoutMs: 10,
    });
    let releaseFetch: () => void = () => undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          releaseFetch = () => resolve(ok());
        }),
    );

    const first = client.request(
      'embedding',
      'http://model/v1/embeddings',
      {},
      { timeoutMs: 1_000 },
    );
    await new Promise((resolve) => setTimeout(resolve, 5));

    await expect(
      client.request('embedding', 'http://model/v1/embeddings', {}, { timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ name: 'SemaphoreTimeoutError' });

    releaseFetch();
    await expect(first).resolves.toBeInstanceOf(Response);

    const text = await metrics.render();
    expect(text).toMatch(
      /kb_model_failures_total\{[^}]*endpoint="embedding"[^}]*status="queue_timeout"[^}]*\} 1/,
    );
  });

  it('does not open the breaker for local queue timeouts', async () => {
    const { client, fetchMock } = createClient({
      maxConcurrency: 1,
      queueTimeoutMs: 5,
      circuitFailureThreshold: 1,
    });
    let release: () => void = () => undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(ok());
        }),
    );

    const first = client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 });
    await new Promise((resolve) => setTimeout(resolve, 2));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(
        client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 1_000 }),
      ).rejects.toMatchObject({ name: 'SemaphoreTimeoutError' });
    }
    expect(client.getCircuitState('chat')).toBe('closed');

    release();
    await expect(first).resolves.toBeInstanceOf(Response);
  });

  it('passes an abort signal with the configured timeout', async () => {
    const { client, fetchMock } = createClient();
    fetchMock.mockResolvedValueOnce(ok());

    await client.request('chat', 'http://model/v1/chat', {}, { timeoutMs: 2_500 });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
