import { describe, expect, it } from 'vitest';

import { FeishuEventDeduplicator } from './event-deduplicator';

describe('FeishuEventDeduplicator', () => {
  it('marks the first event as new and the second as seen', () => {
    const deduplicator = new FeishuEventDeduplicator();
    const now = 1_000_000;

    expect(deduplicator.markSeen('evt_1', now)).toBe(true);
    expect(deduplicator.markSeen('evt_1', now + 1)).toBe(false);
  });

  it('allows the same event id after the TTL expires', () => {
    const deduplicator = new FeishuEventDeduplicator();
    const now = 1_000_000;

    expect(deduplicator.markSeen('evt_1', now)).toBe(true);
    expect(deduplicator.markSeen('evt_1', now + 10 * 60_000 + 1)).toBe(true);
  });
});
