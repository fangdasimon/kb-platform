import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { ChatModule } from '../src/infrastructure/model/chat.module';
import { CHAT_PROVIDER } from '../src/infrastructure/model/chat-provider.port';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import { EMBEDDING_PROVIDER } from '../src/infrastructure/model/embedding-provider.port';
import { stableConversationId } from '../src/modules/qa/conversation-id';
import { QaModule } from '../src/modules/qa/qa.module';
import { QaService } from '../src/modules/qa/qa.service';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

const KB_ID = '00000000-0000-4000-8000-0000000000a1';
const DEPT_ID = '00000000-0000-4000-8000-0000000000a2';
const EMPLOYEE_ID = '00000000-0000-4000-8000-0000000000a3';
const DOCUMENT_ID = '00000000-0000-4000-8000-0000000000a4';
const CHUNK_ID = '00000000-0000-4000-8000-0000000000a5';
const UNION_ID = 't010-union';

function embeddingFor(text: string): number[] {
  const vector = new Array<number>(1024).fill(0);
  vector[text.includes('年假') ? 0 : 1] = 1;
  return vector;
}

describe('Q&A exchange', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let qa: QaService;
  let conversationId: string;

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
      .overrideProvider(CHAT_PROVIDER)
      .useValue({
        stream: async function* () {
          await Promise.resolve();
          yield '年假';
          yield ' 5 天。';
          yield '<ref id="c1"/>';
        },
      })
      .compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    qa = moduleRef.get(QaService);
    conversationId = stableConversationId(`feishu:chat:oc_qa:${EMPLOYEE_ID}`);

    await prisma.message.deleteMany({ where: { conversationId } });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.document.deleteMany({ where: { id: DOCUMENT_ID } });
    await prisma.knowledgeBase.deleteMany({ where: { id: KB_ID } });
    await prisma.employee.deleteMany({ where: { id: EMPLOYEE_ID } });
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
    await prisma.document.create({
      data: {
        id: DOCUMENT_ID,
        kbId: KB_ID,
        title: '员工手册',
        sourceUri: 'test/t010-source',
        classification: 1,
        aclGroupIds: [],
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
        aclGroupIds: [],
        classification: 1,
      },
    });

    const retrieval = moduleRef.get(RetrievalService);
    await retrieval.indexChunk({
      chunkId: CHUNK_ID,
      kbId: KB_ID,
      content: '员工每年享有 5 天年假。',
      aclGroupIds: [],
      classification: 1,
    });
  });

  afterAll(async () => {
    await prisma.message.deleteMany({ where: { conversationId } }).catch(() => undefined);
    await prisma.conversation.deleteMany({ where: { id: conversationId } }).catch(() => undefined);
    await prisma.document.deleteMany({ where: { id: DOCUMENT_ID } }).catch(() => undefined);
    await prisma.knowledgeBase.deleteMany({ where: { id: KB_ID } }).catch(() => undefined);
    await prisma.employee.deleteMany({ where: { id: EMPLOYEE_ID } }).catch(() => undefined);
    await prisma.department.deleteMany({ where: { id: DEPT_ID } }).catch(() => undefined);
    await moduleRef.close();
  });

  it('answers with a citation and persists both messages', async () => {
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
    expect(answer.answer).toContain('年假 5 天。[1]');
    expect(answer.answer).toContain('参考资料：');
    expect(answer.references).toHaveLength(1);
    expect(answer.references[0]?.chunkId).toBe(CHUNK_ID);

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
      expect.arrayContaining([expect.objectContaining({ chunkId: CHUNK_ID })]),
    );
  });

  it('does not persist anything for an unknown employee', async () => {
    const before = await prisma.message.count({ where: { conversationId } });

    await expect(
      qa.answer({
        unionId: 'unknown-union',
        channel: 'feishu',
        conversationKey: 'chat:oc_qa',
        question: '年假有几天？',
      }),
    ).rejects.toThrowError(/employee/);

    const after = await prisma.message.count({ where: { conversationId } });
    expect(after).toBe(before);
  });
});
