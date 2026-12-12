import type { OnApplicationShutdown } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppConfigService } from '../../config/app-config.service';
import { parseRedisUrl } from '../../infrastructure/queue/redis-connection';

export const OAUTH_STATE_STORE = Symbol('OAUTH_STATE_STORE');
export const OAUTH_STATE_PREFIX = 'auth:oauth_state:';

export interface OAuthStateStore {
  save(state: string, ttlSeconds: number): Promise<void>;
  /** Atomically reads and deletes the state; false when missing/expired. */
  consume(state: string): Promise<boolean>;
}

@Injectable()
export class RedisOAuthStateStore implements OAuthStateStore, OnApplicationShutdown {
  private readonly client: Redis;

  constructor(config: AppConfigService) {
    this.client = new Redis({
      ...parseRedisUrl(config.redisUrl),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
  }

  async save(state: string, ttlSeconds: number): Promise<void> {
    await this.ensureConnected();
    await this.client.set(`${OAUTH_STATE_PREFIX}${state}`, '1', 'EX', ttlSeconds);
  }

  async consume(state: string): Promise<boolean> {
    await this.ensureConnected();
    const value = await this.client.getdel(`${OAUTH_STATE_PREFIX}${state}`);
    return value !== null;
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
