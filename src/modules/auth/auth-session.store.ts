import type { OnApplicationShutdown } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppConfigService } from '../../config/app-config.service';
import { parseRedisUrl } from '../../infrastructure/queue/redis-connection';

export const AUTH_SESSION_STORE = Symbol('AUTH_SESSION_STORE');
export const AUTH_SESSION_PREFIX = 'auth:session:';

export interface StoredSession {
  employeeId: string;
  unionId: string;
  csrfToken: string;
}

export interface AuthSessionStore {
  save(sessionId: string, session: StoredSession, ttlSeconds: number): Promise<void>;
  find(sessionId: string, ttlSeconds: number): Promise<StoredSession | null>;
  delete(sessionId: string): Promise<void>;
}

@Injectable()
export class RedisAuthSessionStore implements AuthSessionStore, OnApplicationShutdown {
  private readonly client: Redis;

  constructor(config: AppConfigService) {
    this.client = new Redis({
      ...parseRedisUrl(config.redisUrl),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
  }

  async save(sessionId: string, session: StoredSession, ttlSeconds: number): Promise<void> {
    await this.ensureConnected();
    await this.client.set(
      `${AUTH_SESSION_PREFIX}${sessionId}`,
      JSON.stringify(session),
      'EX',
      ttlSeconds,
    );
  }

  async find(sessionId: string, ttlSeconds: number): Promise<StoredSession | null> {
    await this.ensureConnected();
    const key = `${AUTH_SESSION_PREFIX}${sessionId}`;
    const raw = await this.client.get(key);
    if (!raw) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredSession>;
      if (
        typeof parsed.employeeId !== 'string' ||
        typeof parsed.unionId !== 'string' ||
        typeof parsed.csrfToken !== 'string'
      ) {
        await this.client.del(key);
        return null;
      }
      // Sliding expiry: an active admin keeps the session alive.
      await this.client.expire(key, ttlSeconds);
      return {
        employeeId: parsed.employeeId,
        unionId: parsed.unionId,
        csrfToken: parsed.csrfToken,
      };
    } catch {
      await this.client.del(key);
      return null;
    }
  }

  async delete(sessionId: string): Promise<void> {
    await this.ensureConnected();
    await this.client.del(`${AUTH_SESSION_PREFIX}${sessionId}`);
  }

  onApplicationShutdown(): void {
    this.client.disconnect();
  }

  private async ensureConnected(): Promise<void> {
    if (this.client.status === 'wait') {
      await this.client.connect();
    }
  }
}
