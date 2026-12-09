import { createHash } from 'node:crypto';

const SHA1_BYTES = 20;

/**
 * The conversations table has no chat_id column in P0, so derive a stable
 * UUID from channel + chat + employee. This keeps one conversation per
 * Feishu chat/user across restarts without a schema change. The bytes are
 * laid out as a UUID v5 (version/variant bits) so Postgres accepts the value.
 */
export function stableConversationId(key: string): string {
  const hash = createHash('sha1').update(key).digest();
  if (hash.length !== SHA1_BYTES) {
    throw new Error('unexpected conversation id hash length');
  }

  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;

  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
