import { describe, expect, it } from 'vitest';

import { parseRedisUrl } from './redis-connection';

describe('parseRedisUrl', () => {
  it('parses host, port and database', () => {
    expect(parseRedisUrl('redis://localhost:6379/0')).toEqual({
      host: 'localhost',
      port: 6379,
      db: 0,
      maxRetriesPerRequest: null,
    });
  });

  it('parses credentials, database and TLS', () => {
    expect(parseRedisUrl('rediss://user:secret@redis.example.com:6380/2')).toEqual({
      host: 'redis.example.com',
      port: 6380,
      username: 'user',
      password: 'secret',
      db: 2,
      tls: {},
      maxRetriesPerRequest: null,
    });
  });

  it('strips IPv6 brackets from the host', () => {
    expect(parseRedisUrl('redis://[::1]:6379/0')).toMatchObject({ host: '::1', port: 6379, db: 0 });
  });

  it('rejects non-redis protocols', () => {
    expect(() => parseRedisUrl('http://localhost:6379/0')).toThrowError(/redis/);
  });

  it('rejects an invalid database index', () => {
    expect(() => parseRedisUrl('redis://localhost:6379/not-a-number')).toThrowError(/database/);
  });
});
