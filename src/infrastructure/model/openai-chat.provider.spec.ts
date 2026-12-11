import { afterEach, describe, expect, it, vi } from 'vitest';

import { MetricsService } from '../../common/metrics/metrics.service';
import type { AppConfigService } from '../../config/app-config.service';
import { ModelHttpClient } from '../resilience/model-http.client';
import { OpenAiChatProvider } from './openai-chat.provider';

const config = {
  modelBaseUrl: 'http://model.local/v1/',
  modelApiKey: 'secret-key',
  chatModel: 'chat-model',
  chatTimeoutMs: 60_000,
} as unknown as AppConfigService;

function streamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();

  return {
    ok: true,
    status: 200,
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
  } as unknown as Response;
}

async function collect(stream: AsyncIterable<string>): Promise<string[]> {
  const tokens: string[] = [];
  for await (const token of stream) {
    tokens.push(token);
  }
  return tokens;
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

describe('OpenAiChatProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('streams tokens and sends the configured request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        streamResponse([
          'data: {"choices":[{"delta":{"content":"年假"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"有五天"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiChatProvider(config, createClient());
    await expect(
      collect(provider.stream([{ role: 'user', content: '年假有几天？' }])),
    ).resolves.toEqual(['年假', '有五天']);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://model.local/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer secret-key' }),
        body: expect.stringContaining('"model":"chat-model"'),
      }),
    );
  });

  it('handles events split across network chunks', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([
            'data: {"choices":[{"delta":{"content":"a"',
            '}}]}\n\ndata: {"choices":[{"delta":{"content":"b"}}]}',
            '\n\ndata: [DONE]\n\n',
          ]),
        ),
    );

    const provider = new OpenAiChatProvider(config, createClient());
    await expect(collect(provider.stream([]))).resolves.toEqual(['a', 'b']);
  });

  it('rejects a non-success response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429, body: null }));

    const provider = new OpenAiChatProvider(config, createClient());
    await expect(collect(provider.stream([]))).rejects.toThrowError(/429/);
  });

  it('rejects malformed stream JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse(['data: not-json\n\n'])));

    const provider = new OpenAiChatProvider(config, createClient());
    await expect(collect(provider.stream([]))).rejects.toThrowError(/malformed JSON/);
  });

  it('returns a non-streaming completion with the requested options', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ choices: [{ message: { content: '{"intent":"greeting"}' } }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAiChatProvider(config, createClient());
    const content = await provider.complete([{ role: 'user', content: '你好' }], {
      temperature: 0,
      maxTokens: 200,
    });

    expect(content).toBe('{"intent":"greeting"}');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://model.local/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer secret-key' }),
      }),
    );

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'chat-model',
      stream: false,
      temperature: 0,
      max_tokens: 200,
    });
  });

  it('rejects a completion response without content', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ choices: [] }),
      }),
    );

    const provider = new OpenAiChatProvider(config, createClient());
    await expect(provider.complete([])).rejects.toThrowError(/no content/);
  });

  it('rejects a non-success completion response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));

    const provider = new OpenAiChatProvider(config, createClient());
    await expect(provider.complete([])).rejects.toThrowError(/503/);
  });
});
