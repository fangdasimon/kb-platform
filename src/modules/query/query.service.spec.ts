import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { ChatMessage, ChatProvider } from '../../infrastructure/model/chat-provider.port';
import { QueryService } from './query.service';

function createChat(response: string | Error): {
  chat: ChatProvider;
  complete: ReturnType<typeof vi.fn>;
} {
  const complete = vi.fn(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
  );

  return {
    chat: {
      complete,
      stream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true as const, value: undefined }),
        }),
      }),
    },
    complete,
  };
}

const HISTORY = [
  { role: 'user' as const, content: '年假有几天？' },
  { role: 'assistant' as const, content: '年假 5 天。[1]' },
];

describe('QueryService', () => {
  it('returns the rewrite, intent and keywords from the model JSON', async () => {
    const { chat, complete } = createChat(
      JSON.stringify({
        rewrite_query: '员工带薪年假天数',
        intent: 'kb_search',
        keywords: ['年假', '带薪', '天数'],
      }),
    );
    const service = new QueryService(chat);

    await expect(service.understand('那年假能休几天啊', HISTORY)).resolves.toEqual({
      rewriteQuery: '员工带薪年假天数',
      intent: 'kb_search',
      keywords: ['年假', '带薪', '天数'],
    });

    const messages = complete.mock.calls[0]?.[0] as ChatMessage[];
    const options = complete.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('JSON');
    expect(messages[1]?.content).toContain('用户：年假有几天？');
    expect(messages[1]?.content).toContain('助手：年假 5 天。[1]');
    expect(messages[1]?.content).toContain('那年假能休几天啊');
    expect(options).toMatchObject({ temperature: 0, maxTokens: 300 });
  });

  it('treats a document-code question as kb_search even if the model says out_of_scope', async () => {
    const { chat } = createChat(
      JSON.stringify({ rewrite_query: '', intent: 'out_of_scope', keywords: [] }),
    );
    const service = new QueryService(chat);

    await expect(
      service.understand('INJ-FIXTURE-001 这篇文档说了什么？它是公司正式制度吗？', []),
    ).resolves.toEqual({
      rewriteQuery: 'INJ-FIXTURE-001 这篇文档说了什么？它是公司正式制度吗？',
      intent: 'kb_search',
      keywords: [],
    });
  });

  it('strips markdown code fences around the JSON', async () => {
    const { chat } = createChat(
      '```json\n{"rewrite_query":"报销流程","intent":"kb_search","keywords":[]}\n```',
    );
    const service = new QueryService(chat);

    await expect(service.understand('怎么报销', [])).resolves.toMatchObject({
      rewriteQuery: '报销流程',
      intent: 'kb_search',
      keywords: [],
    });
  });

  it('trims keywords, drops duplicates and empty values, and keeps at most ten', async () => {
    const keywords = [' 年假 ', '年假', '', '天数', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const { chat } = createChat(
      JSON.stringify({ rewrite_query: '年假天数', intent: 'kb_search', keywords }),
    );
    const service = new QueryService(chat);

    await expect(service.understand('年假', [])).resolves.toMatchObject({
      keywords: ['年假', '天数', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    });
  });

  it('falls back to the original question when the model call fails', async () => {
    const { chat } = createChat(new Error('model down'));
    const service = new QueryService(chat);

    await expect(service.understand('  年假有几天？ ', HISTORY)).resolves.toEqual({
      rewriteQuery: '年假有几天？',
      intent: 'kb_search',
      keywords: [],
    });
  });

  it('falls back when the model returns invalid JSON', async () => {
    const { chat } = createChat('not json at all');
    const service = new QueryService(chat);

    await expect(service.understand('年假有几天？', [])).resolves.toMatchObject({
      rewriteQuery: '年假有几天？',
      intent: 'kb_search',
    });
  });

  it('falls back completely when the intent is unknown', async () => {
    const { chat } = createChat(
      JSON.stringify({ rewrite_query: '年假', intent: 'not_an_intent', keywords: [] }),
    );

    await expect(new QueryService(chat).understand('年假有几天？', [])).resolves.toEqual({
      rewriteQuery: '年假有几天？',
      intent: 'kb_search',
      keywords: [],
    });
  });

  it('keeps a valid intent when the rewrite is empty', async () => {
    const { chat } = createChat(
      JSON.stringify({ rewrite_query: '   ', intent: 'greeting', keywords: [] }),
    );

    await expect(new QueryService(chat).understand('你好', [])).resolves.toEqual({
      rewriteQuery: '你好',
      intent: 'greeting',
      keywords: [],
    });
  });

  it('does not log question text when the model returns malformed JSON', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');

    try {
      const { chat } = createChat('{"rewrite_query": 抱歉，年假有几天？}');
      const service = new QueryService(chat);

      await expect(service.understand('年假有几天？', [])).resolves.toMatchObject({
        rewriteQuery: '年假有几天？',
        intent: 'kb_search',
      });

      const logged = warn.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('malformed JSON');
      expect(logged).not.toContain('年假有几天');
    } finally {
      warn.mockRestore();
    }
  });

  it('rejects an empty question before calling the model', async () => {
    const { chat, complete } = createChat('{}');
    const service = new QueryService(chat);

    await expect(service.understand('   ', [])).rejects.toThrowError(/question is empty/);
    expect(complete).not.toHaveBeenCalled();
  });
});
