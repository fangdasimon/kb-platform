import { afterEach, describe, expect, it, vi } from 'vitest';

import { MetricsService } from '../../common/metrics/metrics.service';
import type { AppConfigService } from '../../config/app-config.service';
import { ModelHttpClient } from '../resilience/model-http.client';
import { OpenAiEmbeddingProvider } from './openai-embedding.provider';

const config = {
  modelBaseUrl: 'http://model.local/v1/',
  modelApiKey: 'secret-key',
  embeddingModel: 'embed-model',
  embeddingDim: 2,
  embeddingTimeoutMs: 60_000,
} as unknown as AppConfigService;

function response(body: unknown, ok = true, status = 200) {
  return { ok, status, json: () => Promise.resolve(body) };
}

function createClient(): ModelHttpClient {
  return new ModelHttpClient(
    {
      maxAttempts: 1,
      retryBaseMs: 0,
      retryMaxMs: 0,
      circuitFailureThreshold: 100,
      maxConcurrency: 10,
      queueTimeoutMs: 5_000,
      circuitCooldownMs: 0,
    },
    new MetricsService('test'),
  );
}

describe('OpenAiEmbeddingProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the configured request and returns the embedding', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ data: [{ embedding: [0.1, 0.2] }] }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiEmbeddingProvider(config, createClient());
    await expect(provider.embed('hello')).resolves.toEqual([0.1, 0.2]);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://model.local/v1/embeddings',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer secret-key' }),
        body: JSON.stringify({ model: 'embed-model', input: ['hello'] }),
      }),
    );
  });

  it('batches inputs and orders vectors by response index', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      response({
        data: [
          { index: 1, embedding: [3, 4] },
          { index: 0, embedding: [1, 2] },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiEmbeddingProvider(config, createClient());
    await expect(provider.embedBatch(['first', 'second'])).resolves.toEqual([
      [1, 2],
      [3, 4],
    ]);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://model.local/v1/embeddings',
      expect.objectContaining({
        body: JSON.stringify({ model: 'embed-model', input: ['first', 'second'] }),
      }),
    );
  });

  it('rejects a batch whose vector count does not match the inputs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ data: [{ index: 0, embedding: [1, 2] }] })),
    );

    const provider = new OpenAiEmbeddingProvider(config, createClient());
    await expect(provider.embedBatch(['first', 'second'])).rejects.toThrowError(/vector count/);
  });

  it('rejects empty batch input before making a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiEmbeddingProvider(config, createClient());
    await expect(provider.embedBatch([])).rejects.toThrowError(/empty/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an embedding with the wrong dimension', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ data: [{ embedding: [1, 2, 3] }] })),
    );

    const provider = new OpenAiEmbeddingProvider(config, createClient());
    await expect(provider.embed('hello')).rejects.toThrowError(/invalid dimension/);
  });

  it('rejects a non-2xx response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 502)));

    const provider = new OpenAiEmbeddingProvider(config, createClient());
    await expect(provider.embed('hello')).rejects.toThrowError(/502/);
  });

  it('rejects empty text before making a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiEmbeddingProvider(config, createClient());
    await expect(provider.embed('   ')).rejects.toThrowError(/empty/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
