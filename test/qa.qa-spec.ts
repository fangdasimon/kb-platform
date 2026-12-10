import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { ChatModule } from '../src/infrastructure/model/chat.module';
import type { ChatMessage } from '../src/infrastructure/model/chat-provider.port';
import { CHAT_PROVIDER } from '../src/infrastructure/model/chat-provider.port';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import { EMBEDDING_PROVIDER } from '../src/infrastructure/model/embedding-provider.port';
import { RERANK_PROVIDER } from '../src/infrastructure/model/rerank-provider.port';
import { stableConversationId } from '../src/modules/qa/conversation-id';
import { QaModule } from '../src/modules/qa/qa.module';
import { GREETING_REPLY, QaService } from '../src/modules/qa/qa.service';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

const KB_ID = '00000000-0000-4000-8000-0000000000a1';
const DEPT_ID = '00000000-0000-4000-8000-0000000000a2';
const EMPLOYEE_ID = '00000000-0000-4000-8000-0000000000a3';
const DOCUMENT_ID = '00000000-0000-4000-8000-0000000000a4';
const CHUNK_ID = '00000000-0000-4000-8000-0000000000a5';
const OTHER_KB_ID = '00000000-0000-4000-8000-0000000000a6';
const OTHER_DOCUMENT_ID = '00000000-0000-4000-8000-0000000000a7';
const OTHER_CHUNK_ID = '00000000-0000-4000-8000-0000000000a8';
const INACTIVE_EMPLOYEE_ID = '00000000-0000-4000-8000-0000000000a9';
const UNION_ID = 't010-union';
const INACTIVE_UNION_ID = 't010-left-union';
const ACL_GROUP_ID = '00000000-0000-4000-8000-0000000000aa';

function embeddingFor(text: string): number[] {
  const vector = new Array<number>(1024).fill(0);
  vector[text.includes('年假') ? 0 : 1] = 1;
  return vector;
}

describe('Q&A exchange', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let qa: QaService;
  let retrieval: RetrievalService;
  let conversationId: string;
  let greetingConversationId: string;
  let historyConversationId: string;
  let webConversationId: string;
  let capturedMessages: ChatMessage[] = [];
  const rewriteMessages: ChatMessage[][] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule,
        PrismaModule,
        ChatModule,
        EmbeddingModule,
        RetrievalModule,
        QaModule,
      ],
    })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({ embed: (text: string) => Promise.resolve(embeddingFor(text)) })
      .overrideProvider(RERANK_PROVIDER)
      .useValue({
        rerank: (_query: string, documents: string[]) =>
          Promise.resolve(
            documents.map((_document, index) => ({ index, score: 0.9 - index * 0.1 })),
          ),
      })
      .overrideProvider(CHAT_PROVIDER)
      .useValue({
        complete: (messages: ChatMessage[]) => {
          rewriteMessages.push(messages);
          const isGreeting = (messages.at(-1)?.content ?? '').includes('你好');
          return Promise.resolve(
            JSON.stringify({
              rewrite_query: isGreeting ? '你好' : '年假 天数',
              intent: isGreeting ? 'greeting' : 'kb_search',
              keywords: isGreeting ? [] : ['年假', '天数'],
            }),
          );
        },
        stream: async function* (messages: ChatMessage[]) {
          capturedMessages = messages;
          await Promise.resolve();
          yield '年假';
          yield ' 5 天。';
          yield '<ref id="c1"/>';
          yield '<ref id="c2"/>';
        },
      })
      .compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    qa = moduleRef.get(QaService);
    retrieval = moduleRef.get(RetrievalService);
    conversationId = stableConversationId(`feishu:chat:oc_qa:${EMPLOYEE_ID}`);
    greetingConversationId = stableConversationId(`feishu:chat:oc_greeting:${EMPLOYEE_ID}`);
    historyConversationId = stableConversationId(`feishu:chat:oc_history:${EMPLOYEE_ID}`);
    webConversationId = stableConversationId(`web:session-web:${EMPLOYEE_ID}`);

    const testConversationIds = [
      conversationId,
      greetingConversationId,
      historyConversationId,
      webConversationId,
    ];
    await prisma.message.deleteMany({
      where: { conversationId: { in: testConversationIds } },
    });
    await prisma.conversation.deleteMany({
      where: { id: { in: testConversationIds } },
    });
    await prisma.document.deleteMany({
      where: { id: { in: [DOCUMENT_ID, OTHER_DOCUMENT_ID] } },
    });
    await prisma.knowledgeBase.deleteMany({ where: { id: { in: [KB_ID, OTHER_KB_ID] } } });
    await prisma.employee.deleteMany({
      where: { id: { in: [EMPLOYEE_ID, INACTIVE_EMPLOYEE_ID] } },
    });
    await prisma.department.deleteMany({ where: { id: DEPT_ID } });

    await prisma.department.create({
      data: {
        id: DEPT_ID,
        parentId: null,
        path: `/test/${DEPT_ID}`,
        name: 'T-010 Department',
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.employee.create({
      data: {
        id: EMPLOYEE_ID,
        unionId: UNION_ID,
        name: 'T-010 User',
        status: 'active',
        employeeNo: 'T010-001',
        email: null,
        title: null,
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.employee.create({
      data: {
        id: INACTIVE_EMPLOYEE_ID,
        unionId: INACTIVE_UNION_ID,
        name: 'T-010 Leaver',
        status: 'left',
        employeeNo: 'T010-002',
        email: null,
        title: null,
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.aclGroup.create({
      data: {
        id: ACL_GROUP_ID,
        type: 'group',
        refId: null,
        name: 'T-010 ACL',
        classification: 1,
      },
    });
    await prisma.aclGroupMember.create({
      data: {
        groupId: ACL_GROUP_ID,
        subjectType: 'employee',
        subjectId: EMPLOYEE_ID,
      },
    });
    await prisma.knowledgeBase.create({
      data: {
        id: KB_ID,
        name: 'T-010 KB',
        ownerDeptId: DEPT_ID,
        defaultPermission: 'read',
        classification: 1,
        createdBy: EMPLOYEE_ID,
      },
    });
    await prisma.knowledgeBase.create({
      data: {
        id: OTHER_KB_ID,
        name: 'T-010 other KB',
        ownerDeptId: DEPT_ID,
        defaultPermission: 'read',
        classification: 1,
        createdBy: EMPLOYEE_ID,
      },
    });
    await prisma.document.create({
      data: {
        id: DOCUMENT_ID,
        kbId: KB_ID,
        title: '员工手册',
        sourceUri: 'test/t010-source',
        classification: 1,
        aclGroupIds: [ACL_GROUP_ID],
        derivedFrom: [],
        status: 'completed',
      },
    });
    await prisma.document.create({
      data: {
        id: OTHER_DOCUMENT_ID,
        kbId: OTHER_KB_ID,
        title: '其他部门手册',
        sourceUri: 'test/t010-other-source',
        classification: 1,
        aclGroupIds: [ACL_GROUP_ID],
        derivedFrom: [],
        status: 'completed',
      },
    });
    await prisma.chunk.create({
      data: {
        id: CHUNK_ID,
        docId: DOCUMENT_ID,
        kbId: KB_ID,
        chunkIndex: 0,
        content: '员工每年享有 5 天年假。',
        aclGroupIds: [ACL_GROUP_ID],
        classification: 1,
      },
    });
    await prisma.chunk.create({
      data: {
        id: OTHER_CHUNK_ID,
        docId: OTHER_DOCUMENT_ID,
        kbId: OTHER_KB_ID,
        chunkIndex: 0,
        content: '其他部门年假规定：每年 15 天。',
        aclGroupIds: [ACL_GROUP_ID],
        classification: 1,
      },
    });

    await retrieval.indexChunk({
      chunkId: CHUNK_ID,
      kbId: KB_ID,
      content: '员工每年享有 5 天年假。',
      aclGroupIds: [ACL_GROUP_ID],
      classification: 1,
    });
    await retrieval.indexChunk({
      chunkId: OTHER_CHUNK_ID,
      kbId: OTHER_KB_ID,
      content: '其他部门年假规定：每年 15 天。',
      aclGroupIds: [ACL_GROUP_ID],
      classification: 1,
    });
  });

  afterAll(async () => {
    const testConversationIds = [
      conversationId,
      greetingConversationId,
      historyConversationId,
      webConversationId,
    ];
    await prisma.message
      .deleteMany({ where: { conversationId: { in: testConversationIds } } })
      .catch(() => undefined);
    await prisma.conversation
      .deleteMany({ where: { id: { in: testConversationIds } } })
      .catch(() => undefined);
    await prisma.document
      .deleteMany({ where: { id: { in: [DOCUMENT_ID, OTHER_DOCUMENT_ID] } } })
      .catch(() => undefined);
    await prisma.knowledgeBase
      .deleteMany({ where: { id: { in: [KB_ID, OTHER_KB_ID] } } })
      .catch(() => undefined);
    await prisma.aclGroupMember
      .deleteMany({ where: { groupId: ACL_GROUP_ID } })
      .catch(() => undefined);
    await prisma.aclGroup.deleteMany({ where: { id: ACL_GROUP_ID } }).catch(() => undefined);
    await prisma.employee
      .deleteMany({ where: { id: { in: [EMPLOYEE_ID, INACTIVE_EMPLOYEE_ID] } } })
      .catch(() => undefined);
    await prisma.department.deleteMany({ where: { id: DEPT_ID } }).catch(() => undefined);
    await moduleRef.close();
  });

  it('answers with a citation, scopes the prompt to the configured KB and persists both messages', async () => {
    const tokens: string[] = [];
    const answer = await qa.answer(
      {
        unionId: UNION_ID,
        channel: 'feishu',
        conversationKey: 'chat:oc_qa',
        question: '年假有几天？',
      },
      (token) => {
        tokens.push(token);
      },
    );

    expect(tokens.join('')).toContain('年假');
    expect(capturedMessages[0]?.role).toBe('system');
    expect(capturedMessages[1]?.content).toContain('[c1] 文档：员工手册');
    expect(capturedMessages[1]?.content).toContain('员工每年享有 5 天年假。');
    expect(capturedMessages[1]?.content).toContain('问题：年假有几天？');
    expect(capturedMessages[1]?.content).not.toContain('其他部门手册');

    expect(answer.answer).toContain('年假 5 天。[1]');
    expect(answer.answer).toContain('参考资料：');
    expect(answer.answer).not.toContain('其他部门');
    expect(answer.references).toHaveLength(1);
    expect(answer.references[0]?.chunkId).toBe(CHUNK_ID);
    expect(answer.references[0]?.chunkIds).toEqual([CHUNK_ID]);

    const messages = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
    });

    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[0]?.content).toBe('年假有几天？');
    expect(messages[1]?.role).toBe('assistant');
    expect(messages[1]?.content).toContain('年假 5 天。[1]');
    expect(messages[1]?.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ chunkId: CHUNK_ID, chunkIds: [CHUNK_ID] }),
      ]),
    );
  });

  it('answers a greeting without retrieval and persists the exchange', async () => {
    const searchSpy = vi.spyOn(retrieval, 'hybridSearch');

    try {
      const answer = await qa.answer({
        unionId: UNION_ID,
        channel: 'feishu',
        conversationKey: 'chat:oc_greeting',
        question: '你好',
      });

      expect(searchSpy).not.toHaveBeenCalled();
      expect(answer).toEqual({ answer: GREETING_REPLY, references: [] });

      const messages = await prisma.message.findMany({
        where: { conversationId: greetingConversationId },
        orderBy: { createdAt: 'asc' },
      });
      expect(messages).toHaveLength(2);
      expect(messages[0]?.role).toBe('user');
      expect(messages[1]?.content).toBe(GREETING_REPLY);
    } finally {
      searchSpy.mockRestore();
    }
  });

  it('persists a web conversation with the web channel', async () => {
    const answer = await qa.answer({
      unionId: UNION_ID,
      channel: 'web',
      conversationKey: 'session-web',
      question: '年假有几天？',
    });

    expect(answer.references).toHaveLength(1);
    const conversation = await prisma.conversation.findUnique({
      where: { id: webConversationId },
    });
    expect(conversation?.channel).toBe('web');
    expect(conversation?.userId).toBe(EMPLOYEE_ID);
  });

  it('loads prior turns in chronological order for the rewrite prompt', async () => {
    rewriteMessages.length = 0;

    await qa.answer({
      unionId: UNION_ID,
      channel: 'feishu',
      conversationKey: 'chat:oc_history',
      question: '年假有几天？',
    });
    await qa.answer({
      unionId: UNION_ID,
      channel: 'feishu',
      conversationKey: 'chat:oc_history',
      question: '那病假呢？',
    });

    expect(rewriteMessages).toHaveLength(2);
    const secondPrompt = rewriteMessages[1]?.at(-1)?.content ?? '';
    expect(secondPrompt).toContain('用户：年假有几天？');
    expect(secondPrompt).toContain('助手：年假 5 天。');
    expect(secondPrompt).toContain('那病假呢？');

    const messages = await prisma.message.findMany({
      where: { conversationId: historyConversationId },
      orderBy: { createdAt: 'asc' },
    });
    expect(messages).toHaveLength(4);
  });

  it('returns a permission answer without retrieving or persisting for an unknown employee', async () => {
    const searchSpy = vi.spyOn(retrieval, 'hybridSearch');
    const beforeConversations = await prisma.conversation.count();
    const beforeMessages = await prisma.message.count();

    try {
      const answer = await qa.answer({
        unionId: 'unknown-union',
        channel: 'feishu',
        conversationKey: 'chat:oc_qa',
        question: '年假有几天？',
      });

      expect(answer.answer).toContain('权限');
      expect(answer.references).toEqual([]);
      expect(searchSpy).not.toHaveBeenCalled();
      expect(await prisma.conversation.count()).toBe(beforeConversations);
      expect(await prisma.message.count()).toBe(beforeMessages);
    } finally {
      searchSpy.mockRestore();
    }
  });

  it('returns a permission answer without retrieval or persistence for a leaver', async () => {
    const searchSpy = vi.spyOn(retrieval, 'hybridSearch');
    const beforeConversations = await prisma.conversation.count();
    const beforeMessages = await prisma.message.count();

    try {
      const answer = await qa.answer({
        unionId: INACTIVE_UNION_ID,
        channel: 'feishu',
        conversationKey: 'chat:oc_qa',
        question: '年假有几天？',
      });

      expect(answer.answer).toContain('权限');
      expect(answer.references).toEqual([]);
      expect(searchSpy).not.toHaveBeenCalled();
      expect(await prisma.conversation.count()).toBe(beforeConversations);
      expect(await prisma.message.count()).toBe(beforeMessages);
    } finally {
      searchSpy.mockRestore();
    }
  });
});
