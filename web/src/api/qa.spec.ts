import { afterEach, describe, expect, it, vi } from 'vitest';

import { setSessionForTest } from '../auth/session';
import { setUnauthorizedHandler } from './client';
import { QaStreamError, streamQuestion } from './qa';

const encoder = new TextEncoder();

function sseResponse(frames: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
  setSessionForTest(null);
});

describe('streamQuestion', () => {
  it('streams tokens, references and the final answer', async () => {
    setSessionForTest({
      employeeId: 'employee-1',
      name: 'Employee',
      roles: { platformAdmin: false, knowledgeAdmin: false },
      directDepartments: [],
      csrfToken: 'csrf-1',
    });
    const reference = {
      chunkId: 'chunk-1',
      documentId: 'doc-1',
      title: '员工手册',
      similarity: 0.9,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        sseResponse([
          'event: references\ndata: [{"chunkId":"chunk-1","documentId":"doc-1","title":"员工手册","similarity":0.9}]\n\n',
          'event: answer\ndata: {"text":"年假"}\n\n',
          'event: answer\ndata: {"text":"有 10 天"}\n\n',
          'event: complete\ndata: {"messageId":"msg-1","answer":"年假有 10 天","references":[{"chunkId":"chunk-1","documentId":"doc-1","title":"员工手册","similarity":0.9}]}\n\n',
        ]),
      );
    vi.stubGlobal('fetch', fetchMock);

    const tokens: string[] = [];
    const references: unknown[] = [];
    const result = await streamQuestion(
      { question: '年假有几天？', sessionId: 'session-1' },
      {
        onAnswer: (token) => tokens.push(token),
        onReferences: (value) => references.push(value),
      },
    );

    expect(tokens).toEqual(['年假', '有 10 天']);
    expect(references).toEqual([[reference]]);
    expect(result.answer).toBe('年假有 10 天');
    expect(result.references).toHaveLength(1);

    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/qa/stream');
    expect((init.headers as Record<string, string>)['x-csrf-token']).toBe('csrf-1');
    expect(JSON.parse(String(init.body))).toEqual({
      question: '年假有几天？',
      sessionId: 'session-1',
    });
  });

  it('handles CRLF split across stream chunks', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: answer\r\ndata: {"text":"年假"}\r',
            '\n\r\nevent: complete\r\ndata: {"messageId":"m","answer":"年假","references":[]}\r\n\r\n',
          ]),
        ),
    );

    const result = await streamQuestion({ question: '年假', sessionId: 's' }, {});
    expect(result.answer).toBe('年假');
  });

  it('throws the server error frame', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: error\ndata: {"code":"QA_FAILED","message":"抱歉，处理失败，请稍后重试。"}\n\n',
          ]),
        ),
    );

    await expect(
      streamQuestion({ question: '测试', sessionId: 'session-1' }, {}),
    ).rejects.toBeInstanceOf(QaStreamError);
  });

  it('notifies the app when the stream request has no session', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'expired' } }), {
          status: 401,
        }),
      ),
    );

    await expect(
      streamQuestion({ question: '测试', sessionId: 'session-1' }, {}),
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
