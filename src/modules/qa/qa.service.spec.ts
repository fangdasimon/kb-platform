import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { runWithRequestContext } from '../../common/logging/request-context';
import type { MetricsService } from '../../common/metrics/metrics.service';
import type { AppConfigService } from '../../config/app-config.service';
import type { ChatMessage, ChatProvider } from '../../infrastructure/model/chat-provider.port';
import type { AclService } from '../acl/acl.service';
import type { UserAccess } from '../acl/acl.types';
import type { AuditService } from '../audit/audit.service';
import type { QueryService } from '../query/query.service';
import type { QueryHistoryMessage, QueryUnderstanding } from '../query/query.types';
import type { ContextService } from '../retrieval/context.service';
import type { FusedSearchResult } from '../retrieval/fusion';
import type { RankedCandidate } from '../retrieval/mmr';
import type { MmrService } from '../retrieval/mmr.service';
import type { RerankService } from '../retrieval/rerank.service';
import type { RetrievalService } from '../retrieval/retrieval.service';
import type { QaRepository } from './qa.repository';
import {
  FOLLOW_UP_REPLY,
  GREETING_REPLY,
  INACTIVE_EMPLOYEE_REPLY,
  NO_ANSWER,
  OUT_OF_SCOPE_REPLY,
  QaService,
} from './qa.service';

const config = { qaKbId: 'kb-1', logFullContent: false } as unknown as AppConfigService;
const TEST_GROUP = '00000000-0000-4000-8000-0000000000aa';

const DEFAULT_ACCESS: UserAccess = {
  employeeId: 'employee-1',
  unionId: 'union-1',
  name: 'Test User',
  status: 'active',
  departments: [],
  directDepartments: [],
  groups: [
    {
      id: TEST_GROUP,
      type: 'dept',
      name: 'Test Dept',
      classification: 1,
    },
  ],
  clearance: 1,
};

const results: FusedSearchResult[] = [
  {
    chunkId: 'chunk-1',
    documentId: 'doc-1',
    documentTitle: '员工手册',
    content: '年假 5 天。',
    parentId: null,
    chunkIndex: 0,
    rrfScore: 0.95,
  },
];

const DEFAULT_UNDERSTANDING: QueryUnderstanding = {
  rewriteQuery: '年假有几天？',
  intent: 'kb_search',
  keywords: [],
};

function createService(
  options: {
    access?: UserAccess | null;
    results?: FusedSearchResult[];
    denied?: { documentId: string; title: string }[];
    chat?: ChatProvider;
    understanding?: QueryUnderstanding;
    history?: QueryHistoryMessage[];
    rerank?: RerankService;
    mmr?: MmrService;
    context?: ContextService;
  } = {},
) {
  const access = options.access === undefined ? DEFAULT_ACCESS : options.access;
  const getUserAccessByUnionId = vi.fn().mockResolvedValue(access);
  const acl = {
    getUserAccessByUnionId,
    toRetrievalScope: (value: UserAccess) => ({
      aclGroupIds: value.groups.map((group) => group.id),
      maxClassification: value.clearance,
    }),
  } as unknown as AclService;
  const findRecentMessages = vi.fn().mockResolvedValue(options.history ?? []);
  const saveExchange = vi.fn().mockResolvedValue(undefined);
  const repository: QaRepository = {
    findRecentMessages,
    saveExchange,
  };
  const search = vi.fn().mockResolvedValue(options.results ?? results);
  const probeDeniedDocuments = vi.fn().mockResolvedValue(options.denied ?? []);
  const retrieval = { hybridSearch: search, probeDeniedDocuments } as unknown as RetrievalService;
  const chat: ChatProvider = options.chat ?? {
    complete: () => Promise.resolve('{}'),
    stream: () =>
      (async function* () {
        await Promise.resolve();
        yield '年假';
        yield ' 5 天。';
        yield '<ref id="c1"/>';
        yield '<ref id="c9"/>';
      })(),
  };
  const understand = vi.fn().mockResolvedValue(options.understanding ?? DEFAULT_UNDERSTANDING);
  const query = { understand } as unknown as QueryService;
  const rerankCall = vi.fn(
    (_query: string, candidates: FusedSearchResult[]): Promise<FusedSearchResult[]> =>
      Promise.resolve(
        candidates.map((candidate, index) => ({
          ...candidate,
          rerankScore: 0.95 - index * 0.1,
        })),
      ),
  );
  const rerank = options.rerank ?? ({ rerank: rerankCall } as unknown as RerankService);
  const mmrSelect = vi.fn(
    (candidates: FusedSearchResult[], mmrOptions?: { topN?: number }): Promise<RankedCandidate[]> =>
      Promise.resolve(
        candidates.slice(0, mmrOptions?.topN ?? candidates.length).map((candidate) => ({
          ...candidate,
          compositeScore: candidate.rrfScore,
        })),
      ),
  );
  const mmr = options.mmr ?? ({ select: mmrSelect } as unknown as MmrService);
  const expand = vi.fn((candidates: RankedCandidate[]) =>
    Promise.resolve(
      candidates.map((candidate) => ({
        chunkId: candidate.chunkId,
        chunkIds: [candidate.chunkId],
        documentId: candidate.documentId,
        documentTitle: candidate.documentTitle,
        content: candidate.content,
        chunkIndex: candidate.chunkIndex,
        similarity: candidate.rerankScore ?? candidate.rrfScore,
      })),
    ),
  );
  const context = options.context ?? ({ expand } as unknown as ContextService);
  const auditRecord = vi.fn().mockResolvedValue(undefined);
  const audit = { record: auditRecord } as unknown as AuditService;
  const recordQaAnswer = vi.fn();
  const recordRetrieval = vi.fn();
  const recordQaStages = vi.fn();
  const recordFirstToken = vi.fn();
  const metrics = {
    recordQaAnswer,
    recordRetrieval,
    recordQaStages,
    recordFirstToken,
  } as unknown as MetricsService;

  return {
    service: new QaService(
      repository,
      retrieval,
      chat,
      query,
      rerank,
      mmr,
      context,
      acl,
      audit,
      config,
      metrics,
    ),
    repository,
    retrieval,
    search,
    probeDeniedDocuments,
    mmrSelect,
    understand,
    rerank,
    mmr,
    expand,
    saveExchange,
    findRecentMessages,
    getUserAccessByUnionId,
    auditRecord,
    recordQaAnswer,
    recordRetrieval,
    recordQaStages,
    recordFirstToken,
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

    expect(search).toHaveBeenCalledWith(
      '年假有几天？',
      'kb-1',
      10,
      expect.objectContaining({ aclGroupIds: [TEST_GROUP], maxClassification: 1 }),
    );
    expect(tokens).toEqual(['年假', ' 5 天。', '<ref id="c1"/>', '<ref id="c9"/>']);
    expect(answer.answer).toBe('年假 5 天。[1]\n\n参考资料：\n1. 《员工手册》');
    expect(answer.references).toEqual([
      {
        chunkId: 'chunk-1',
        chunkIds: ['chunk-1'],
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
      complete: () => Promise.resolve('{}'),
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
      complete: () => Promise.resolve('{}'),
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
      complete: () => Promise.resolve('{}'),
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

  it('returns a permission answer for unknown or inactive employees before retrieval', async () => {
    const { service, search, saveExchange, auditRecord } = createService({ access: null });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    expect(answer).toEqual({ answer: INACTIVE_EMPLOYEE_REPLY, references: [] });
    expect(answer.answer).toContain('权限');
    expect(search).not.toHaveBeenCalled();
    expect(saveExchange).not.toHaveBeenCalled();
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'qa.answer',
        result: 'denied',
        reason: 'EMPLOYEE_NOT_FOUND',
      }),
    );
  });

  it('returns a permission answer when the only matching documents are denied', async () => {
    const { service, search, probeDeniedDocuments, saveExchange, auditRecord } = createService({
      results: [],
      denied: [{ documentId: 'doc-rd', title: '代码评审规范' }],
    });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '单次 PR 不超过多少行？',
    });

    expect(search).toHaveBeenCalled();
    expect(probeDeniedDocuments).toHaveBeenCalled();
    expect(answer.answer).toContain('权限');
    expect(answer.answer).toContain('代码评审规范');
    expect(answer.references).toEqual([]);
    expect(saveExchange).toHaveBeenCalledWith(
      expect.objectContaining({ answer: answer.answer, references: [] }),
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'qa.answer', result: 'denied', reason: 'ACL_DENIED' }),
    );
  });

  it('skips retrieval and probes when the employee has no groups', async () => {
    const access: UserAccess = {
      ...DEFAULT_ACCESS,
      employeeId: 'contractor-1',
      unionId: 'contractor',
      groups: [],
      clearance: 0,
    };
    const { service, search, probeDeniedDocuments } = createService({
      access,
      results: [],
      denied: [{ documentId: 'doc-rd', title: '生产数据规定' }],
    });

    const answer = await service.answer({
      unionId: 'contractor',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '生产数据怎么脱敏？',
    });

    expect(search).not.toHaveBeenCalled();
    expect(probeDeniedDocuments).toHaveBeenCalled();
    expect(answer.answer).toContain('权限');
  });

  it('returns a permission answer when the model cannot answer but a denied document matches', async () => {
    const chat: ChatProvider = {
      complete: () => Promise.resolve('{}'),
      stream: () =>
        (async function* () {
          await Promise.resolve();
          yield '制度中没有规定。';
        })(),
    };
    const { service, probeDeniedDocuments, auditRecord } = createService({
      chat,
      denied: [{ documentId: 'doc-rd', title: '研发规范' }],
    });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '研发部代码评审要求多少行？',
    });

    expect(answer.answer).toContain('权限');
    expect(answer.answer).toContain('研发规范');
    expect(answer.references).toEqual([]);
    expect(probeDeniedDocuments).toHaveBeenCalled();
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'qa.answer', result: 'denied', reason: 'ACL_DENIED' }),
    );
  });

  it('does not persist when the model fails', async () => {
    const chat: ChatProvider = {
      complete: () => Promise.resolve('{}'),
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

  it('emits retrieved references before the first token', async () => {
    const order: string[] = [];
    let references: unknown[] = [];
    const { service } = createService();

    await service.answer(
      {
        unionId: 'union-1',
        channel: 'web',
        conversationKey: 'session-1',
        question: '年假有几天？',
      },
      () => {
        order.push('token');
      },
      (emitted) => {
        order.push('references');
        references = emitted;
      },
    );

    expect(order[0]).toBe('references');
    expect(references).toEqual([
      expect.objectContaining({ chunkId: 'chunk-1', chunkIds: ['chunk-1'] }),
    ]);
  });

  it('emits empty references for a greeting', async () => {
    const emitted: unknown[] = [];
    const { service } = createService({
      understanding: { rewriteQuery: '你好', intent: 'greeting', keywords: [] },
    });

    await service.answer(
      {
        unionId: 'union-1',
        channel: 'web',
        conversationKey: 'session-1',
        question: '你好',
      },
      () => undefined,
      (references) => {
        emitted.push(...references);
      },
    );

    expect(emitted).toEqual([]);
  });

  it('answers a greeting without retrieving or calling the model', async () => {
    const { service, search, saveExchange } = createService({
      understanding: { rewriteQuery: '你好', intent: 'greeting', keywords: [] },
    });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '你好',
    });

    expect(search).not.toHaveBeenCalled();
    expect(answer).toEqual({ answer: GREETING_REPLY, references: [] });
    expect(saveExchange).toHaveBeenCalledWith(
      expect.objectContaining({ question: '你好', answer: GREETING_REPLY, references: [] }),
    );
  });

  it('routes out-of-scope questions to a fixed reply without retrieval', async () => {
    const { service, search } = createService({
      understanding: { rewriteQuery: '帮我查工资', intent: 'out_of_scope', keywords: [] },
    });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '帮我查工资',
    });

    expect(search).not.toHaveBeenCalled();
    expect(answer).toEqual({ answer: OUT_OF_SCOPE_REPLY, references: [] });
  });

  it('answers a non-knowledge follow-up without retrieval', async () => {
    const { service, search } = createService({
      understanding: { rewriteQuery: '谢谢', intent: 'follow_up', keywords: [] },
    });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '谢谢',
    });

    expect(search).not.toHaveBeenCalled();
    expect(answer).toEqual({ answer: FOLLOW_UP_REPLY, references: [] });
  });

  it('answers chit-chat without retrieval', async () => {
    const { service, search } = createService({
      understanding: { rewriteQuery: '今天天气不错', intent: 'chitchat', keywords: [] },
    });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '今天天气不错',
    });

    expect(search).not.toHaveBeenCalled();
    expect(answer).toEqual({ answer: GREETING_REPLY, references: [] });
  });

  it('retrieves for clarification and summarize intents', async () => {
    for (const intent of ['clarification', 'summarize'] as const) {
      const { service, search } = createService({
        understanding: { rewriteQuery: '年假规定', intent, keywords: ['年假'] },
      });

      await service.answer({
        unionId: 'union-1',
        channel: 'feishu',
        conversationKey: 'oc-1',
        question: '那这个呢？',
      });

      expect(search).toHaveBeenCalledWith(
        '年假规定',
        'kb-1',
        10,
        expect.objectContaining({ maxClassification: 1 }),
      );
    }
  });

  it('passes recent history to query understanding', async () => {
    const history: QueryHistoryMessage[] = [
      { role: 'user', content: '年假有几天？' },
      { role: 'assistant', content: '年假 5 天。[1]' },
    ];
    const { service, understand, findRecentMessages } = createService({ history });

    await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '那病假呢？',
    });

    expect(findRecentMessages).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f-]{36}$/), 6);
    expect(understand).toHaveBeenCalledWith('那病假呢？', history);
  });

  it('uses the MMR-selected order for the prompt and references', async () => {
    let captured: ChatMessage[] = [];
    const chat: ChatProvider = {
      complete: () => Promise.resolve('{}'),
      stream: (messages) => {
        captured = messages;
        return (async function* () {
          await Promise.resolve();
          yield '按第二份制度回答。';
          yield '<ref id="c1"/>';
        })();
      },
    };
    const twoResults: FusedSearchResult[] = [
      {
        chunkId: 'chunk-1',
        documentId: 'doc-1',
        documentTitle: '员工手册',
        content: '年假 5 天。',
        parentId: null,
        chunkIndex: 0,
        rrfScore: 0.02,
      },
      {
        chunkId: 'chunk-2',
        documentId: 'doc-2',
        documentTitle: '第二份制度',
        content: '病假 10 天。',
        parentId: null,
        chunkIndex: 1,
        rrfScore: 0.01,
      },
    ];
    const mmr = {
      select: (candidates: FusedSearchResult[]) =>
        Promise.resolve(
          [...candidates].reverse().map((candidate) => ({
            ...candidate,
            compositeScore: candidate.rrfScore,
          })),
        ),
    } as unknown as MmrService;
    const { service } = createService({ results: twoResults, chat, mmr });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    // Skipping MMR would leave the rerank order (员工手册 first) and fail here.
    expect(captured[1]?.content).toContain('[c1] 文档：第二份制度');
    expect(answer.answer).toContain('[1]');
    expect(answer.references[0]?.title).toBe('第二份制度');
    expect(answer.references[0]?.similarity).toBe(0.85);
  });

  it('uses expanded parent content in the prompt', async () => {
    let captured: ChatMessage[] = [];
    const chat: ChatProvider = {
      complete: () => Promise.resolve('{}'),
      stream: (messages) => {
        captured = messages;
        return (async function* () {
          await Promise.resolve();
          yield '回答。';
          yield '<ref id="c1"/>';
        })();
      },
    };
    const context = {
      expand: (candidates: RankedCandidate[]) =>
        Promise.resolve([
          {
            chunkId: candidates[0]?.chunkId ?? '',
            chunkIds: [candidates[0]?.chunkId ?? ''],
            documentId: candidates[0]?.documentId ?? '',
            documentTitle: candidates[0]?.documentTitle ?? '',
            content: '父块完整内容',
            chunkIndex: 0,
            similarity: 0.9,
          },
        ]),
    } as unknown as ContextService;
    const { service } = createService({ chat, context });

    const answer = await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    expect(captured[1]?.content).toContain('父块完整内容');
    expect(captured[1]?.content).not.toContain('年假 5 天。');
    expect(answer.references[0]?.similarity).toBe(0.9);
  });

  it('passes the answer top-k to MMR and keeps only four sources', async () => {
    let captured: ChatMessage[] = [];
    const chat: ChatProvider = {
      complete: () => Promise.resolve('{}'),
      stream: (messages) => {
        captured = messages;
        return (async function* () {
          await Promise.resolve();
          yield '回答。';
          yield '<ref id="c1"/>';
        })();
      },
    };
    const sixResults: FusedSearchResult[] = Array.from({ length: 6 }, (_, index) => ({
      chunkId: `chunk-${index + 1}`,
      documentId: `doc-${index + 1}`,
      documentTitle: `制度 ${index + 1}`,
      content: `内容 ${index + 1}`,
      parentId: null,
      chunkIndex: index,
      rrfScore: 0.06 - index * 0.01,
    }));
    const { service, mmrSelect } = createService({ results: sixResults, chat });

    await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    expect(mmrSelect).toHaveBeenCalledWith(expect.any(Array), { topN: 4 });
    expect(captured[1]?.content).toContain('[c4] 文档：制度 4');
    expect(captured[1]?.content).not.toContain('[c5]');
  });

  it('retrieves with the rewritten query and generates from the original question', async () => {
    let captured: ChatMessage[] = [];
    const chat: ChatProvider = {
      complete: () => Promise.resolve('{}'),
      stream: (messages) => {
        captured = messages;
        return (async function* () {
          await Promise.resolve();
          yield '年假 5 天。';
          yield '<ref id="c1"/>';
        })();
      },
    };
    const { service, search } = createService({
      chat,
      understanding: {
        rewriteQuery: '员工带薪年假天数 制度',
        intent: 'kb_search',
        keywords: ['年假', '带薪'],
      },
    });

    await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假能休几天啊',
    });

    expect(search).toHaveBeenCalledWith(
      '员工带薪年假天数 制度',
      'kb-1',
      10,
      expect.objectContaining({ maxClassification: 1 }),
    );
    expect(captured[1]?.content).toContain('问题：年假能休几天啊');
  });

  it('logs outcome and timings with the request id and a hashed question', async () => {
    const { service } = createService();
    const log = vi.spyOn(Logger.prototype, 'log');

    await runWithRequestContext({ requestId: 'req-qa-log', entryPoint: 'http' }, async () => {
      await service.answer({
        unionId: 'union-1',
        channel: 'web',
        conversationKey: 'session-1',
        question: '年假有几天？',
      });
    });

    const messages: unknown[] = log.mock.calls.map((call) => call[0] as unknown);
    const entry = messages.find(
      (message): message is Record<string, unknown> =>
        typeof message === 'object' &&
        message !== null &&
        (message as Record<string, unknown>).event === 'qa_answer_completed',
    );

    expect(entry).toMatchObject({
      requestId: 'req-qa-log',
      entryPoint: 'http',
      channel: 'web',
      outcome: 'answered',
      referenceCount: 1,
      contentLength: 6,
    });
    expect(entry?.contentHash).toMatch(/^[0-9a-f]{16}$/);
    expect(entry).not.toHaveProperty('content');
  });

  it('records retrieval, answer outcome and stage metrics', async () => {
    const { service, recordQaAnswer, recordRetrieval, recordQaStages, recordFirstToken } =
      createService();

    await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '年假有几天？',
    });

    expect(recordRetrieval).toHaveBeenCalledWith(true);
    expect(recordQaAnswer).toHaveBeenCalledWith('answered');
    expect(recordQaStages).toHaveBeenCalledWith(
      expect.objectContaining({
        searchMs: expect.any(Number),
        rerankMs: expect.any(Number),
        contextMs: expect.any(Number),
        generationMs: expect.any(Number),
      }),
    );
    expect(recordFirstToken).toHaveBeenCalledWith('feishu', expect.any(Number));
  });

  it('records no_answer when the model finds no policy', async () => {
    const { service, recordQaAnswer, recordRetrieval } = createService({
      chat: {
        complete: () => Promise.resolve('{}'),
        stream: () =>
          (async function* () {
            await Promise.resolve();
            yield '制度中没有规定。';
          })(),
      },
    });

    await service.answer({
      unionId: 'union-1',
      channel: 'feishu',
      conversationKey: 'oc-1',
      question: '火箭怎么发射？',
    });

    expect(recordRetrieval).toHaveBeenCalledWith(true);
    expect(recordQaAnswer).toHaveBeenCalledWith('no_answer');
  });
});
