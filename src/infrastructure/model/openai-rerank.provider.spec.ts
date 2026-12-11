import { afterEach, describe, expect, it, vi } from 'vitest';

import { MetricsService } from '../../common/metrics/metrics.service';
import type { AppConfigService } from '../../config/app-config.service';
import { ModelHttpClient } from '../resilience/model-http.client';
import { OpenAiRerankProvider } from './openai-rerank.provider';

const config = {
  modelBaseUrl: 'http://model.local/v1/',
  modelApiKey: 'secret-key',
  rerankModel: 'rerank-model',
  rerankTimeoutMs: 60_000,
} as unknown as AppConfigService;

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

describe('OpenAiRerankProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the query and documents and returns valid scores sorted by relevance', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          results: [
            { index: 1, relevance_score: 0.9 },
            { index: 0, relevance_score: 0.4 },
            { index: 0, relevance_score: 0.2 },
            { index: 9, relevance_score: 0.7 },
            { index: 2, relevance_score: 'bad' },
          ],
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiRerankProvider(config, createClient());
    const results = await provider.rerank('年假', ['a', 'b'], 2);

    expect(results).toEqual([
      { index: 1, score: 0.9 },
      { index: 0, score: 0.4 },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://model.local/v1/rerank',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer secret-key' }),
      }),
    );

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'rerank-model',
      query: '年假',
      documents: ['a', 'b'],
      top_n: 2,
    });
  });

  it('returns no results without calling the gateway for an empty document list', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiRerankProvider(config, createClient());

    await expect(provider.rerank('年假', [])).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a non-success response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));

    const provider = new OpenAiRerankProvider(config, createClient());
    await expect(provider.rerank('年假', ['a'])).rejects.toThrowError(/503/);
  });

  it('rejects a response whose results cannot be mapped back to documents', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ results: [{ index: 99, relevance_score: 0.9 }] }),
      }),
    );

    const provider = new OpenAiRerankProvider(config, createClient());
    await expect(provider.rerank('年假', ['a'])).rejects.toThrowError(/no usable results/);
  });

  it('rejects a response without a results array', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }),
    );

    const provider = new OpenAiRerankProvider(config, createClient());
    await expect(provider.rerank('年假', ['a'])).rejects.toThrowError(/results/);
  });
});
