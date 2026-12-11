import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { MODEL_HTTP_CLIENT, type ModelHttpClient } from '../resilience/model-http.client';
import type { EmbeddingProvider } from './embedding-provider.port';

interface EmbeddingResponseItem {
  index?: unknown;
  embedding?: unknown;
}

@Injectable()
export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly dimension: number;
  private readonly timeoutMs: number;

  constructor(
    config: AppConfigService,
    @Inject(MODEL_HTTP_CLIENT) private readonly client: ModelHttpClient,
  ) {
    this.baseUrl = config.modelBaseUrl.replace(/\/$/, '');
    this.apiKey = config.modelApiKey;
    this.model = config.embeddingModel;
    this.dimension = config.embeddingDim;
    this.timeoutMs = config.embeddingTimeoutMs;
  }

  async embed(text: string): Promise<number[]> {
    const embeddings = await this.embedBatch([text]);
    const embedding = embeddings[0];
    if (!embedding) {
      throw new Error('embedding response is missing the requested vector');
    }
    return embedding;
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      throw new Error('embedding input is empty');
    }
    if (texts.some((text) => text.trim().length === 0)) {
      throw new Error('embedding text is empty');
    }

    const response = await this.client.request(
      'embedding',
      `${this.baseUrl}/embeddings`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: this.model, input: texts }),
      },
      { timeoutMs: this.timeoutMs },
    );

    const body = (await response.json()) as { data?: EmbeddingResponseItem[] };
    const data = body.data;
    if (!Array.isArray(data) || data.length !== texts.length) {
      throw new Error(
        `embedding response vector count mismatch: expected ${texts.length}, got ${
          Array.isArray(data) ? data.length : 0
        }`,
      );
    }

    const embeddings = new Array<number[]>(texts.length);
    for (const [position, item] of data.entries()) {
      const index = item.index === undefined ? position : item.index;
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= texts.length
      ) {
        throw new Error('embedding response has an invalid index');
      }
      embeddings[index] = this.parseEmbedding(item.embedding);
    }

    if (embeddings.some((embedding) => embedding === undefined)) {
      throw new Error('embedding response is missing vectors');
    }

    return embeddings;
  }

  private parseEmbedding(embedding: unknown): number[] {
    if (
      !Array.isArray(embedding) ||
      embedding.length !== this.dimension ||
      !embedding.every((value) => typeof value === 'number' && Number.isFinite(value))
    ) {
      throw new Error('embedding response has an invalid dimension or values');
    }
    return embedding as number[];
  }
}
