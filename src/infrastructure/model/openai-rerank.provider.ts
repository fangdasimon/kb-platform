import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { MODEL_HTTP_CLIENT, type ModelHttpClient } from '../resilience/model-http.client';
import type { RerankDocumentResult, RerankProvider } from './rerank-provider.port';

interface RerankResponse {
  results?: Array<{ index?: unknown; relevance_score?: unknown }>;
}

@Injectable()
export class OpenAiRerankProvider implements RerankProvider {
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
    this.model = config.rerankModel;
    this.timeoutMs = config.rerankTimeoutMs;
  }

  async rerank(query: string, documents: string[], topN?: number): Promise<RerankDocumentResult[]> {
    if (documents.length === 0) {
      return [];
    }

    const response = await this.client.request(
      'rerank',
      `${this.baseUrl}/rerank`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          query,
          documents,
          ...(topN === undefined ? {} : { top_n: topN }),
        }),
      },
      { timeoutMs: this.timeoutMs, maxAttempts: 1 },
    );

    const body = (await response.json()) as RerankResponse;
    if (!Array.isArray(body.results)) {
      throw new Error('rerank response has no results');
    }

    // The gateway may echo duplicates or out-of-range indexes. Keep the best
    // score per document and ignore anything that cannot be mapped back.
    const best = new Map<number, number>();
    for (const item of body.results) {
      if (typeof item !== 'object' || item === null) {
        continue;
      }
      const index = item.index;
      const score = item.relevance_score;
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= documents.length ||
        typeof score !== 'number' ||
        !Number.isFinite(score)
      ) {
        continue;
      }

      const previous = best.get(index);
      if (previous === undefined || score > previous) {
        best.set(index, score);
      }
    }

    // An empty/unusable result set is a gateway failure, not "all scores zero":
    // throwing lets RerankService retry and then fall back to the full RRF list.
    if (best.size === 0) {
      throw new Error('rerank response had no usable results');
    }

    return [...best.entries()]
      .map(([index, score]) => ({ index, score }))
      .sort((left, right) => right.score - left.score || left.index - right.index);
  }
}
