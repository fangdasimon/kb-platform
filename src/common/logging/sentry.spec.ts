import { beforeEach, describe, expect, it } from 'vitest';

import {
  captureException,
  initSentry,
  isSentryEnabled,
  resetSentryForTests,
  scrubSentryEvent,
} from './sentry';

describe('sentry gate', () => {
  beforeEach(() => {
    resetSentryForTests();
  });

  it('stays disabled when no DSN is configured', () => {
    expect(initSentry({ environment: 'test' })).toBe(false);
    expect(isSentryEnabled()).toBe(false);
    expect(() => captureException(new Error('boom'))).not.toThrow();
  });

  it('enables only when a DSN is provided', () => {
    expect(
      initSentry({ dsn: 'https://public@127.0.0.1:9/1', environment: 'test', release: 'abc' }),
    ).toBe(true);
    expect(isSentryEnabled()).toBe(true);
  });

  it('scrubs request, user and breadcrumb data before sending', () => {
    const event = {
      event_id: 'evt-1',
      request: {
        headers: { authorization: 'Bearer secret', cookie: 'session=1' },
        data: { question: '薪酬带宽是多少' },
        query_string: 'unionId=someone',
      },
      user: { id: 'employee-1', email: 'a@example.com' },
      breadcrumbs: [{ message: 'question 薪酬带宽是多少', data: { body: 'secret' } }],
      extra: { requestId: 'req-1' },
      tags: { entryPoint: 'http' },
    } as unknown as Record<string, unknown>;

    const scrubbed = scrubSentryEvent(event);

    expect(scrubbed.request).toBeUndefined();
    expect(scrubbed.user).toBeUndefined();
    expect(scrubbed.breadcrumbs).toBeUndefined();
    expect(scrubbed.extra).toEqual({ requestId: 'req-1' });
    expect(scrubbed.tags).toEqual({ entryPoint: 'http' });
  });
});
