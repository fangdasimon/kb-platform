import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import type { ChatMessage, ChatProvider } from '../../infrastructure/model/chat-provider.port';
import type { VectorSearchResult } from '../retrieval/retrieval.repository';
import type { RetrievalService } from '../retrieval/retrieval.service';
import type { QaRepository } from './qa.repository';
import { NO_ANSWER, QaService, UnknownEmployeeError } from './qa.service';

const config = { qaKbId: 'kb-1' } as unknown as AppConfigService;

const results: VectorSearchResult[] = [
  {
    chunkId: 'chunk-1',
    documentId: 'doc-1',
    documentTitle: '员工手册',
    content: '年假 5 天。',
    similarity: 0.95,
  },
];

function createService(
  options: {
    employee?: { id: string } | null;
    results?: VectorSearchResult[];
    chat?: ChatProvider;
  } = {},
) {
  const employee = options.employee === undefined ? { id: 'employee-1' } : options.employee;
  const findActiveEmployeeByUnionId = vi.fn().mockResolvedValue(employee);
  const saveExchange = vi.fn().mockResolvedValue(undefined);
  const repository: QaRepository = { findActiveEmployeeByUnionId, saveExchange };
  const search = vi.fn().mockResolvedValue(options.results ?? results);
  const retrieval = { search } as unknown as RetrievalService;
  const chat: ChatProvider = options.chat ?? {
    stream: () =>
      (async function* () {
        await Promise.resolve();
        yield '年假';
        yield ' 5 天。';
        yield '<ref id="c1"/>';
        yield '<ref id="c9"/>';
      })(),
  };

  return {
    service: new QaService(repository, retrieval, chat, config),
    repository,
    retrieval,
    search,
    saveExchange,
    findActiveEmployeeByUnionId,
  };
}

describe('QaService', () => {
  it('retrieves, streams, maps known citations and persists the exchange', async () => {
    const { service, saveExchange, search } = createService();
    const tokens: string[] = [];

    const answer = await service.answer(
      {
        unionId: 'union-1',
        channel: 'feishu',
        conversationKey: 'oc-1',
        question: ' 年假有几天？ ',
      },
      (token) => {
        tokens.push(token);
      },
    );

    expect(search).toHaveBeenCalledWith('年假有几天？', 'kb-1', 3);
    expect(tokens).toEqual(['年假', ' 5 天。', '<ref id="c1"/>', '<ref id="c9"/>']);
    expect(answer.answer).toBe('年假 5 天。[1]\n\n参考资料：\n1. 《员工手册》');
    expect(answer.references).toEqual([
      {
        chunkId: 'chunk-1',
        documentId: 'doc-1',
        title: '员工手册',
        similarity: 0.95,
      },
    ]);
    expect(saveExchange).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        employeeId: 'employee-1',
        channel: 'feishu',
        question: '年假有几天？',
        answer: '年假 5 天。[1]\n\n参考资料：\n1. 《员工手册》',
        references: answer.references,
      }),
    );
  });

  it('passes the retrieved title, content and question to the model', async () => {
    let captured: ChatMessage[] = [];
    const chat: ChatProvider = {
      stream: (messages) => {
        captured = messages;
        return (async function* () {
          await Promise.resolve();
          yield '年假 5 天。';
          yield '<ref id="c1"/>';
        })();
      },
    };
    const { service } = createService({ chat });

    await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    expect(captured[0]?.role).toBe('system');
    expect(captured[1]?.content).toContain('[c1] 文档：员工手册');
    expect(captured[1]?.content).toContain('年假 5 天。');
    expect(captured[1]?.content).toContain('问题：年假有几天？');
  });

  it('strips paired and malformed ref tags fail-closed', async () => {
    const chat: ChatProvider = {
      stream: () =>
        (async function* () {
          await Promise.resolve();
          yield '年假 5 天。';
          yield '<ref id="c1"></ref>';
          yield '<ref id="c1"/>';
        })(),
    };
    const { service } = createService({ chat });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    expect(answer.answer).toBe('年假 5 天。[1]\n\n参考资料：\n1. 《员工手册》');
    expect(answer.answer).not.toContain('<ref');
  });

  it('attaches retrieval sources when the model omits citations', async () => {
    const chat: ChatProvider = {
      stream: () =>
        (async function* () {
          await Promise.resolve();
          yield '年假 5 天。';
        })(),
    };
    const { service } = createService({ chat });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    expect(answer.answer).toBe('年假 5 天。\n\n参考资料（检索命中）：\n1. 《员工手册》');
    expect(answer.references).toHaveLength(1);
  });

  it('returns the fixed no-answer reply without calling the model', async () => {
    const { service, saveExchange, search } = createService({ results: [] });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '食堂几点开饭？',
    });

    expect(search).toHaveBeenCalled();
    expect(answer).toEqual({ answer: NO_ANSWER, references: [] });
    expect(saveExchange).toHaveBeenCalledWith(
      expect.objectContaining({ answer: NO_ANSWER, references: [] }),
    );
  });

  it('rejects unknown or inactive employees before retrieval', async () => {
    const { service, search } = createService({ employee: null });

    await expect(
      service.answer({
        unionId: 'union-1',
        channel: 'feishu',
        conversationKey: 'oc-1',
        question: '年假有几天？',
      }),
    ).rejects.toBeInstanceOf(UnknownEmployeeError);
    expect(search).not.toHaveBeenCalled();
  });

  it('does not persist when the model fails', async () => {
    const chat: ChatProvider = {
      stream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new Error('model down')),
        }),
      }),
    };
    const { service, saveExchange } = createService({ chat });

    await expect(
      service.answer({
        unionId: 'union-1',
        channel: 'feishu',
        conversationKey: 'oc-1',
        question: '年假有几天？',
      }),
    ).rejects.toThrowError(/model down/);
    expect(saveExchange).not.toHaveBeenCalled();
  });

  it('rejects an empty question', async () => {
    const { service } = createService();

    await expect(
      service.answer({
        unionId: 'union-1',
        channel: 'feishu',
        conversationKey: 'oc-1',
        question: '   ',
      }),
    ).rejects.toThrowError(/question is empty/);
  });
});
