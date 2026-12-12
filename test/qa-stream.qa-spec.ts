import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { Test, type TestingModule } from '@nestjs/testing';
import Redis from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { AppConfigService } from '../src/config/app-config.service';
import type { UserAccess } from '../src/modules/acl/acl.types';
import { AuditService } from '../src/modules/audit/audit.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import { EmployeeAuthGuard } from '../src/modules/auth/employee-auth.guard';
import { QaService, UnknownEmployeeError } from '../src/modules/qa/qa.service';
import { QA_EVENT_STORE, type QaEventStore } from '../src/modules/qa/stream/qa-event.types';
import { QaStreamController } from '../src/modules/qa/stream/qa-stream.controller';
import {
  eventsKeyFor,
  ownerKeyFor,
  RedisQaEventStore,
  registeredKeyFor,
  sequenceKeyFor,
} from '../src/modules/qa/stream/redis-qa-event.store';

interface SseEvent {
  id: number;
  event: string;
  data: unknown;
}

type Behavior = 'ok' | 'slow' | 'delayed' | 'unknown';

const REFERENCE = {
  chunkId: 'chunk-1',
  chunkIds: ['chunk-1'],
  documentId: 'doc-1',
  title: '员工手册',
  similarity: 0.9,
};

function accessFor(unionId: string, employeeId: string): UserAccess {
  return {
    employeeId,
    unionId,
    name: employeeId,
    status: 'active',
    departments: [],
    directDepartments: [],
    groups: [],
    clearance: 0,
  };
}

describe('Q&A SSE stream', () => {
  let moduleRef: TestingModule;
  let app: { listen: (port: number, host: string) => Promise<unknown>; close: () => Promise<void> };
  let baseUrl: string;
  let store: QaEventStore;
  let redis: Redis;
  let behavior: Behavior = 'ok';
  const messageIds: string[] = [];
  const requests: Array<{ channel: string; conversationKey: string }> = [];
  const auditRecord = vi.fn().mockResolvedValue(undefined);

  beforeAll(async () => {
    const qa = {
      answer: vi.fn(
        async (
          request: { channel: string; conversationKey: string },
          onToken: (token: string) => Promise<void>,
          onReferences: (references: unknown[]) => Promise<void>,
        ) => {
          requests.push(request);
          if (behavior === 'unknown') {
            throw new UnknownEmployeeError();
          }
          if (behavior === 'delayed') {
            await delay(300);
          }

          await onReferences([REFERENCE]);
          for (const token of ['年假', ' 5 天。']) {
            if (behavior === 'slow') {
              await delay(120);
            }
            await onToken(token);
          }
          return { answer: '年假 5 天。[1]', references: [REFERENCE] };
        },
      ),
    };

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule],
      controllers: [QaStreamController],
      providers: [
        { provide: QA_EVENT_STORE, useClass: RedisQaEventStore },
        { provide: QaService, useValue: qa },
        {
          provide: AuthService,
          useValue: {
            resolve: (unionId: string): Promise<UserAccess | null> =>
              Promise.resolve(
                unionId === 'union-1'
                  ? accessFor('union-1', 'employee-1')
                  : unionId === 'union-2'
                    ? accessFor('union-2', 'employee-2')
                    : null,
              ),
          },
        },
        EmployeeAuthGuard,
        { provide: AuditService, useValue: { record: auditRecord } },
        {
          provide: AuthSessionService,
          useValue: { find: vi.fn().mockResolvedValue(null), destroy: vi.fn() },
        },
        {
          provide: AppConfigService,
          useValue: {
            authDevMode: true,
            sessionCookieName: 'kb_session',
            redisUrl: process.env.REDIS_URL,
          },
        },
      ],
    }).compile();

    const httpApp = moduleRef.createNestApplication();
    await httpApp.listen(0, '127.0.0.1');
    app = httpApp;
    const server = httpApp.getHttpServer() as {
      address: () => AddressInfo | string | null;
    };
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('test server did not expose a port');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
    store = moduleRef.get(QA_EVENT_STORE);
    redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0');
  });

  beforeEach(() => {
    behavior = 'ok';
  });

  afterAll(async () => {
    for (const messageId of messageIds) {
      await redis.del(
        eventsKeyFor(messageId),
        sequenceKeyFor(messageId),
        registeredKeyFor(messageId),
        ownerKeyFor(messageId),
      );
    }
    await redis.quit();
    await app.close();
  });

  it('streams references, answer tokens and complete in order', async () => {
    const response = await startStream('年假有几天？');
    const messageId = response.headers.get('x-message-id') ?? '';
    messageIds.push(messageId);

    const events = await readSse(response);

    expect(events.map((event) => event.event)).toEqual([
      'references',
      'answer',
      'answer',
      'complete',
    ]);
    expect(events.map((event) => event.id)).toEqual([1, 2, 3, 4]);
    expect(events[0]?.data).toEqual([REFERENCE]);
    expect(events[1]?.data).toEqual({ text: '年假' });
    expect(events[3]?.data).toMatchObject({
      messageId,
      answer: '年假 5 天。[1]',
      references: [REFERENCE],
    });
    expect(requests[0]).toMatchObject({
      channel: 'web',
      conversationKey: expect.stringMatching(/^session-/),
    });
    expect(requests[0]?.conversationKey.startsWith('web:')).toBe(false);
    expect(await redis.ttl(eventsKeyFor(messageId))).toBeGreaterThan(0);
    expect(await redis.ttl(registeredKeyFor(messageId))).toBeGreaterThan(0);
  });

  it('replays a stream registered before its first event', async () => {
    behavior = 'delayed';
    const abort = new AbortController();
    const response = await startStream('年假有几天？', abort.signal);
    const messageId = response.headers.get('x-message-id') ?? '';
    messageIds.push(messageId);

    const replay = await fetch(`${baseUrl}/qa/stream/${messageId}`, {
      headers: { 'last-event-id': '0', 'x-union-id': 'union-1' },
    });
    expect(replay.status).toBe(200);
    const events = await readSse(replay);

    expect(events[0]?.event).toBe('references');
    expect(events.at(-1)?.event).toBe('complete');
    abort.abort();
  });

  it('replays only events after Last-Event-ID without duplicating tokens', async () => {
    behavior = 'slow';
    const response = await startStream('年假有几天？');
    const messageId = response.headers.get('x-message-id') ?? '';
    messageIds.push(messageId);

    const firstRead = await readSse(response, 2);
    expect(firstRead.map((event) => event.id)).toEqual([1, 2]);
    const lastId = firstRead.at(-1)?.id ?? 0;

    await waitForTerminal(store, messageId);

    const replay = await fetch(`${baseUrl}/qa/stream/${messageId}`, {
      headers: { 'last-event-id': String(lastId), 'x-union-id': 'union-1' },
    });
    const replayed = await readSse(replay);

    expect(replayed.length).toBeGreaterThan(0);
    expect(replayed.every((event) => event.id > lastId)).toBe(true);
    expect(replayed.at(-1)?.event).toBe('complete');
    expect(new Set(replayed.map((event) => event.id)).size).toBe(replayed.length);

    const fullReplay = await fetch(`${baseUrl}/qa/stream/${messageId}`, {
      headers: { 'x-union-id': 'union-1' },
    });
    const all = await readSse(fullReplay);
    expect(all.map((event) => event.id)).toEqual([1, 2, 3, 4]);
  });

  it('rejects invalid ids, unknown streams and missing identity', async () => {
    expect((await fetch(`${baseUrl}/qa/stream/not-a-uuid`)).status).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/qa/stream/not-a-uuid`, {
          headers: { 'x-union-id': 'union-1' },
        })
      ).status,
    ).toBe(400);

    const unknown = await fetch(`${baseUrl}/qa/stream/${randomUUID()}`, {
      headers: { 'x-union-id': 'union-1' },
    });
    expect(unknown.status).toBe(404);

    const missingIdentity = await fetch(`${baseUrl}/qa/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: '年假', sessionId: 's1' }),
    });
    expect(missingIdentity.status).toBe(401);

    const invalidBody = await fetch(`${baseUrl}/qa/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-union-id': 'union-1' },
      body: JSON.stringify({ question: '', sessionId: 's1' }),
    });
    expect(invalidBody.status).toBe(400);

    const completed = await startStream('年假有几天？');
    const messageId = completed.headers.get('x-message-id') ?? '';
    messageIds.push(messageId);
    await readSse(completed);

    for (const invalid of ['-1', 'abc']) {
      const response = await fetch(`${baseUrl}/qa/stream/${messageId}`, {
        headers: { 'last-event-id': invalid, 'x-union-id': 'union-1' },
      });
      expect(response.status).toBe(400);
    }
  });

  it('rejects replay by an employee other than the stream owner', async () => {
    const response = await startStream('年假有几天？');
    const messageId = response.headers.get('x-message-id') ?? '';
    messageIds.push(messageId);
    await readSse(response);

    const foreign = await fetch(`${baseUrl}/qa/stream/${messageId}`, {
      headers: { 'x-union-id': 'union-2' },
    });
    expect(foreign.status).toBe(403);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'employee-2',
        action: 'qa.answer',
        resourceType: 'message',
        resourceId: messageId,
        result: 'denied',
        reason: 'STREAM_OWNER_MISMATCH',
      }),
    );

    const owner = await fetch(`${baseUrl}/qa/stream/${messageId}`, {
      headers: { 'x-union-id': 'union-1' },
    });
    expect(owner.status).toBe(200);
    await readSse(owner);
  });

  it('streams an error event for an unknown employee', async () => {
    behavior = 'unknown';
    const response = await startStream('年假有几天？');
    const messageId = response.headers.get('x-message-id') ?? '';
    messageIds.push(messageId);

    const events = await readSse(response);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event: 'error',
      data: { code: 'UNKNOWN_EMPLOYEE' },
    });
  });

  async function startStream(question: string, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(`${baseUrl}/qa/stream`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-union-id': 'union-1',
      },
      body: JSON.stringify({ question, sessionId: `session-${randomUUID()}` }),
      signal,
    });
    expect(response.status).toBe(200);
    return response;
  }
});

async function readSse(response: Response, stopAfter?: number): Promise<SseEvent[]> {
  if (!response.body) {
    throw new Error('response has no body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events: SseEvent[] = [];
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value) {
        buffer += decoder.decode(value as Uint8Array, { stream: true });
      }

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = parseEvent(block);
        if (event) {
          events.push(event);
          if (stopAfter !== undefined && events.length >= stopAfter) {
            await reader.cancel();
            return events;
          }
        }
        boundary = buffer.indexOf('\n\n');
      }

      if (done) {
        return events;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function parseEvent(block: string): SseEvent | null {
  let id: number | undefined;
  let event: string | undefined;
  let data: string | undefined;

  for (const line of block.split('\n')) {
    if (line.startsWith('id: ')) {
      id = Number(line.slice(4));
    } else if (line.startsWith('event: ')) {
      event = line.slice(7);
    } else if (line.startsWith('data: ')) {
      data = line.slice(6);
    }
  }

  if (id === undefined || event === undefined || data === undefined) {
    return null;
  }

  return { id, event, data: JSON.parse(data) as unknown };
}

async function waitForTerminal(store: QaEventStore, messageId: string): Promise<void> {
  const deadline = Date.now() + 5_000;

  while (Date.now() < deadline) {
    const events = await store.list(messageId, 0);
    if (events.some((event) => event.type === 'complete' || event.type === 'error')) {
      return;
    }
    await delay(50);
  }

  throw new Error(`stream ${messageId} did not finish`);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
