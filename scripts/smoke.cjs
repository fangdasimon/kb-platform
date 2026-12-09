// End-to-end smoke: inject one Feishu text event through the real handler,
// retrieval, chat provider and Postgres, then assert the persisted answer.
// Usage: node scripts/smoke.cjs (requires build + seeded demo data)
process.env.FEISHU_ENABLED = 'false';

require('dotenv').config({ quiet: true });

const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');

const { AppModule } = require('../dist/app.module');
const { FEISHU_MESSENGER } = require('../dist/modules/channel/feishu/feishu.port');
const { FeishuMessageHandler } = require('../dist/modules/channel/feishu/feishu-message.handler');
const { PrismaService } = require('../dist/infrastructure/db/prisma.service');

const UNION_ID = process.env.DEMO_UNION_ID || 'demo-union-001';
const QUESTION = process.env.SMOKE_QUESTION || '年假有几天？';

async function main() {
  const sent = [];
  const messenger = {
    sendText: (chatId, text) => {
      sent.push({ chatId, text });
      return Promise.resolve(`smoke-${sent.length}`);
    },
  };

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FEISHU_MESSENGER)
    .useValue(messenger)
    .compile();

  try {
    await moduleRef.init();
    const handler = moduleRef.get(FeishuMessageHandler);
    const prisma = moduleRef.get(PrismaService);

    const before = await prisma.message.count();
    const startedAt = Date.now();
    await handler.handle({
      header: { event_id: `smoke-${Date.now()}` },
      event: {
        sender: { sender_type: 'user', sender_id: { union_id: UNION_ID } },
        message: {
          message_id: 'om_smoke',
          chat_id: 'oc_smoke',
          chat_type: 'p2p',
          message_type: 'text',
          content: JSON.stringify({ text: QUESTION }),
        },
      },
    });

    assert.equal(sent.length, 2, 'expected an acknowledgement and one final answer');
    const [ack, finalMessage] = sent;
    assert.match(ack?.text ?? '', /已收到/, 'missing immediate acknowledgement');
    const final = finalMessage?.text;
    assert.ok(final, 'no final answer was produced; is the demo user seeded?');
    assert.match(final, /参考资料|制度中没有/, `unexpected reply: ${final}`);
    assert.match(final, /年假/, `reply does not answer the question: ${final}`);

    const after = await prisma.message.count();
    assert.equal(after, before + 2, 'expected one user and one assistant message');
    const assistant = await prisma.message.findFirst({
      where: { role: 'assistant' },
      orderBy: { createdAt: 'desc' },
    });
    const references = Array.isArray(assistant?.references) ? assistant.references : [];
    assert.ok(references.length > 0, 'no references were persisted');

    console.log(
      JSON.stringify(
        {
          ok: true,
          latencyMs: Date.now() - startedAt,
          question: QUESTION,
          reply: final.slice(0, 200),
          messagesAdded: after - before,
          referenceCount: references.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await moduleRef.close();
  }
}

main().catch((error) => {
  console.error(`smoke failed: ${error.message}`);
  process.exit(1);
});
