import { Injectable } from '@nestjs/common';

const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 10_000;

@Injectable()
export class FeishuEventDeduplicator {
  private readonly seen = new Map<string, number>();

  markSeen(eventId: string, now = Date.now()): boolean {
    this.prune(now);

    if (this.seen.has(eventId)) {
      return false;
    }

    this.seen.set(eventId, now);

    if (this.seen.size > MAX_ENTRIES) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) {
        this.seen.delete(oldest);
      }
    }

    return true;
  }

  private prune(now: number): void {
    for (const [eventId, seenAt] of this.seen) {
      if (now - seenAt > TTL_MS) {
        this.seen.delete(eventId);
      }
    }
  }
}
