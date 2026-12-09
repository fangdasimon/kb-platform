import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import type { EmbeddingProvider } from './embedding-provider.port';

const EMBEDDING_TIMEOUT_MS = 30_000;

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
    if (text.trim().length === 0) {
      throw new Error('embedding text is empty');
    }

    const response = await fetch(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: this.model, input: text }),
      signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`embedding request failed with status ${response.status}`);
    }

    const body = (await response.json()) as { data?: Array<{ embedding?: unknown }> };
    const embedding = body.data?.[0]?.embedding;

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
