import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppConfigService } from '../../config/app-config.service';
import { parseRedisUrl } from '../../infrastructure/queue/redis-connection';
import type { OrgSyncCursor, OrgSyncCursorStore } from './org-sync-cursor.port';

const CURSOR_KEY = 'org:sync:cursor';

/**
 * Stores the HR revision cursor in Redis. The connection is lazy so building
 * the API/test module does not require Redis until a sync actually runs.
 */
@Injectable()
export class RedisOrgSyncCursorStore implements OrgSyncCursorStore, OnModuleDestroy {
  private client?: Redis;

  constructor(private readonly config: AppConfigService) {}

  async get(): Promise<OrgSyncCursor | null> {
    const client = await this.connect();
    const raw = await client.get(CURSOR_KEY);
    if (!raw) {
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<OrgSyncCursor>;
      if (typeof parsed.source !== 'string' || !Number.isInteger(parsed.revision)) {
        return null;
      }
      return { source: parsed.source, revision: parsed.revision as number };
    } catch {
      return null;
    }
  }

  async set(cursor: OrgSyncCursor): Promise<void> {
    const client = await this.connect();
    await client.set(CURSOR_KEY, JSON.stringify(cursor));
  }

  onModuleDestroy(): void {
    this.client?.disconnect();
  }

  private async connect(): Promise<Redis> {
    if (!this.client) {
      this.client = new Redis({
        ...parseRedisUrl(this.config.redisUrl),
        lazyConnect: true,
        maxRetriesPerRequest: 2,
      });
    }
    if (this.client.status === 'wait') {
      await this.client.connect();
    }
    return this.client;
  }
}
