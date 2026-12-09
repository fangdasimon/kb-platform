import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { OpenAiEmbeddingProvider } from './openai-embedding.provider';

const config = {
  modelBaseUrl: 'http://model.local/v1/',
  modelApiKey: 'secret-key',
  embeddingModel: 'embed-model',
  embeddingDim: 2,
} as unknown as AppConfigService;

function response(body: unknown, ok = true, status = 200) {
  return { ok, status, json: () => Promise.resolve(body) };
}

describe('OpenAiEmbeddingProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the configured request and returns the embedding', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ data: [{ embedding: [0.1, 0.2] }] }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiEmbeddingProvider(config);
    await expect(provider.embed('hello')).resolves.toEqual([0.1, 0.2]);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://model.local/v1/embeddings',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer secret-key' }),
        body: JSON.stringify({ model: 'embed-model', input: 'hello' }),
      }),
    );
  });

  it('rejects an embedding with the wrong dimension', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ data: [{ embedding: [1, 2, 3] }] })),
    );

    const provider = new OpenAiEmbeddingProvider(config);
    await expect(provider.embed('hello')).rejects.toThrowError(/invalid dimension/);
  });

  it('rejects a non-2xx response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 502)));

    const provider = new OpenAiEmbeddingProvider(config);
    await expect(provider.embed('hello')).rejects.toThrowError(/502/);
  });

  it('rejects empty text before making a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiEmbeddingProvider(config);
    await expect(provider.embed('   ')).rejects.toThrowError(/empty/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
