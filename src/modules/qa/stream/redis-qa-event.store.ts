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

  async register(messageId: string, ownerEmployeeId: string): Promise<void> {
    await this.ensureConnected();
    await this.redis
      .multi()
      .set(registeredKeyFor(messageId), '1', 'EX', QA_EVENT_TTL_SECONDS)
      .set(ownerKeyFor(messageId), ownerEmployeeId, 'EX', QA_EVENT_TTL_SECONDS)
      .exec();
  }

  async getOwner(messageId: string): Promise<string | null> {
    await this.ensureConnected();
    return this.redis.get(ownerKeyFor(messageId));
  }

  async exists(messageId: string): Promise<boolean> {
    await this.ensureConnected();
    const [registered, events] = await Promise.all([
      this.redis.exists(registeredKeyFor(messageId)),
      this.redis.exists(eventsKeyFor(messageId)),
    ]);
    return registered === 1 || events === 1;
  }

  async append(messageId: string, type: QaEventType, data: unknown): Promise<QaEvent> {
    await this.ensureConnected();
    const eventsKey = eventsKeyFor(messageId);
    const sequenceKey = sequenceKeyFor(messageId);
    // Single-writer assumption: one generation owns a messageId. `list` still
    // sorts and de-duplicates by id so a retried write cannot duplicate replay.
    const id = await this.redis.incr(sequenceKey);
    const event: QaEvent = { id, type, data };

    await this.redis
      .multi()
      .set(registeredKeyFor(messageId), '1', 'EX', QA_EVENT_TTL_SECONDS)
      .rpush(eventsKey, JSON.stringify(event))
      .expire(eventsKey, QA_EVENT_TTL_SECONDS)
      .expire(sequenceKey, QA_EVENT_TTL_SECONDS)
      .exec();

    return event;
  }

  async list(messageId: string, afterId = 0): Promise<QaEvent[]> {
    await this.ensureConnected();
    const raw = await this.redis.lrange(eventsKeyFor(messageId), 0, -1);
    const byId = new Map<number, QaEvent>();

    for (const entry of raw) {
      const event = parseEvent(entry);
      if (event && !byId.has(event.id)) {
        byId.set(event.id, event);
      }
    }

    return [...byId.values()]
      .filter((event) => event.id > afterId)
      .sort((left, right) => left.id - right.id);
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

export function registeredKeyFor(messageId: string): string {
  return `qa:streams:${messageId}`;
}

export function ownerKeyFor(messageId: string): string {
  return `qa:streams:${messageId}:owner`;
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
