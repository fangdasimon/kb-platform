import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { MODEL_HTTP_CLIENT, type ModelHttpClient } from '../resilience/model-http.client';
import type { ChatCompletionOptions, ChatMessage, ChatProvider } from './chat-provider.port';

const TEMPERATURE = 0;
const MAX_TOKENS = 1024;

interface ChatCompletionChunk {
  choices?: Array<{ delta?: { content?: unknown } }>;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
}

@Injectable()
export class OpenAiChatProvider implements ChatProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(
    config: AppConfigService,
    @Inject(MODEL_HTTP_CLIENT) private readonly client: ModelHttpClient,
  ) {
    this.baseUrl = config.modelBaseUrl.replace(/\/$/, '');
    this.apiKey = config.modelApiKey;
    this.model = config.chatModel;
    this.timeoutMs = config.chatTimeoutMs;
  }

  async complete(messages: ChatMessage[], options: ChatCompletionOptions = {}): Promise<string> {
    const response = await this.client.request(
      'chat',
      `${this.baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: options.temperature ?? TEMPERATURE,
          max_tokens: options.maxTokens ?? MAX_TOKENS,
          stream: false,
        }),
      },
      { timeoutMs: this.timeoutMs },
    );

    const body = (await response.json()) as ChatCompletionResponse;
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.length === 0) {
      throw new Error('chat response has no content');
    }

    return content;
  }

  async *stream(messages: ChatMessage[]): AsyncIterable<string> {
    const response = await this.client.request(
      'chat',
      `${this.baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: TEMPERATURE,
          max_tokens: MAX_TOKENS,
          stream: true,
        }),
      },
      { timeoutMs: this.timeoutMs },
    );

    if (!response.body) {
      throw new Error('chat response has no body');
    }

    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completed = false;

    // SSE events are separated by a blank line; a network chunk may split an
    // event, so keep the tail in `buffer` until the next read completes it.
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          completed = true;
          break;
        }

        buffer += decoder.decode(value, { stream: true });

        while (true) {
          const boundary = /\r?\n\r?\n/.exec(buffer);
          if (!boundary) {
            break;
          }

          const event = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);

          for (const line of event.split(/\r?\n/)) {
            if (!line.startsWith('data:')) {
              continue;
            }

            const data = line.slice(5).trim();
            if (data === '[DONE]') {
              return;
            }

            const token = parseToken(data);
            if (token) {
              yield token;
            }
          }
        }
      }
    } finally {
      if (!completed) {
        // [DONE] (and errors) stop before EOF; cancel the body so the
        // underlying HTTP connection is not left open.
        await reader.cancel().catch(() => undefined);
      }
      reader.releaseLock();
    }
  }
}

function parseToken(data: string): string | null {
  let chunk: ChatCompletionChunk;

  try {
    chunk = JSON.parse(data) as ChatCompletionChunk;
  } catch {
    throw new Error('chat stream returned malformed JSON');
  }

  const content = chunk.choices?.[0]?.delta?.content;
  return typeof content === 'string' && content.length > 0 ? content : null;
}
