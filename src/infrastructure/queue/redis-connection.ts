import type { ConnectionOptions } from 'bullmq';

/**
 * Parses REDIS_URL into the explicit options BullMQ/ioredis expect. Parsing
 * here keeps credentials out of logs and makes TLS/database selection testable.
 */
export function parseRedisUrl(url: string): ConnectionOptions {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('REDIS_URL must be a valid URL');
  }

  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use redis:// or rediss://');
  }

  const db = parsed.pathname.replace(/^\//, '') || '0';
  if (!/^\d+$/.test(db)) {
    throw new Error('REDIS_URL database index must be a non-negative integer');
  }

  const options: ConnectionOptions = {
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: parsed.port.length > 0 ? Number(parsed.port) : 6379,
    db: Number(db),
    maxRetriesPerRequest: null,
  };

  if (parsed.username) {
    options.username = decodeURIComponent(parsed.username);
  }
  if (parsed.password) {
    options.password = decodeURIComponent(parsed.password);
  }
  if (parsed.protocol === 'rediss:') {
    options.tls = {};
  }

  return options;
}
