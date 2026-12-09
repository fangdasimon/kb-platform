import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import type { EmbeddingProvider } from './embedding-provider.port';

const EMBEDDING_TIMEOUT_MS = 30_000;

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

  constructor(config: AppConfigService) {
    this.baseUrl = config.modelBaseUrl.replace(/\/$/, '');
    this.apiKey = config.modelApiKey;
    this.model = config.embeddingModel;
    this.dimension = config.embeddingDim;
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

    const response = await fetch(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`embedding request failed with status ${response.status}`);
    }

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
