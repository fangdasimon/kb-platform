import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

import { AppConfigService } from '../../../config/app-config.service';
import { parseRedisUrl } from '../../../infrastructure/queue/redis-connection';
import type { QaEvent, QaEventStore, QaEventType } from './qa-event.types';

export const QA_EVENT_TTL_SECONDS = 30 * 60;

/**
 * Append-only per-message event log. Redis lists keep replay ordered; the
 * sequence counter makes Last-Event-ID semantics exact even if a writer is
 * retried. The connection is lazy so compiling the app does not require Redis.
 */
@Injectable()
export class RedisQaEventStore implements QaEventStore, OnModuleDestroy {
  private readonly redis: Redis;

  constructor(config: AppConfigService) {
    this.redis = new Redis({
      ...parseRedisUrl(config.redisUrl),
      lazyConnect: true,
      maxRetriesPerRequest: 2,
    });
  }

  async append(messageId: string, type: QaEventType, data: unknown): Promise<QaEvent> {
    await this.ensureConnected();
    const eventsKey = eventsKeyFor(messageId);
    const sequenceKey = sequenceKeyFor(messageId);
    const id = await this.redis.incr(sequenceKey);
    const event: QaEvent = { id, type, data };

    await this.redis
      .multi()
      .rpush(eventsKey, JSON.stringify(event))
      .expire(eventsKey, QA_EVENT_TTL_SECONDS)
      .expire(sequenceKey, QA_EVENT_TTL_SECONDS)
      .exec();

    return event;
  }

  async list(messageId: string, afterId = 0): Promise<QaEvent[]> {
    await this.ensureConnected();
    const raw = await this.redis.lrange(eventsKeyFor(messageId), 0, -1);

    return raw
      .map((entry) => parseEvent(entry))
      .filter((event): event is QaEvent => event !== null && event.id > afterId);
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }

  private async ensureConnected(): Promise<void> {
    if (this.redis.status === 'wait') {
      await this.redis.connect();
    }
  }
}

export function eventsKeyFor(messageId: string): string {
  return `qa:events:${messageId}`;
}

export function sequenceKeyFor(messageId: string): string {
  return `qa:events:${messageId}:seq`;
}

function parseEvent(raw: string): QaEvent | null {
  try {
    const parsed = JSON.parse(raw) as Partial<QaEvent>;
    if (
      typeof parsed.id === 'number' &&
      Number.isInteger(parsed.id) &&
      parsed.id > 0 &&
      (parsed.type === 'references' ||
        parsed.type === 'answer' ||
        parsed.type === 'complete' ||
        parsed.type === 'error')
    ) {
      return { id: parsed.id, type: parsed.type, data: parsed.data };
    }
  } catch {
    // A corrupted entry must not break replay of the rest of the stream.
  }
  return null;
}
