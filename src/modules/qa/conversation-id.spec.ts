import { describe, expect, it } from 'vitest';

import { stableConversationId } from './conversation-id';

describe('stableConversationId', () => {
  it('returns a stable UUID-shaped id for the same key', () => {
    const first = stableConversationId('feishu:oc_1:employee-1');
    const second = stableConversationId('feishu:oc_1:employee-1');

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('returns different ids for different chats', () => {
    expect(stableConversationId('feishu:oc_1:employee-1')).not.toBe(
      stableConversationId('feishu:oc_2:employee-1'),
    );
  });
});
