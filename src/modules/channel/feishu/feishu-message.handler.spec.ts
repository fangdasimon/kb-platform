import { describe, expect, it, vi } from 'vitest';

import { FeishuEventDeduplicator } from './event-deduplicator';
import type { FeishuMessenger } from './feishu.port';
import { FeishuMessageHandler } from './feishu-message.handler';

interface TestEventBody {
  header: { event_id?: string; event_type?: string };
  event: {
    sender?: { sender_type?: string; sender_id?: { open_id?: string } };
    message?: {
      message_id?: string;
      chat_id?: string;
      chat_type?: string;
      message_type?: string;
      content?: string;
    };
  };
}

function createMessageEvent(overrides: Partial<TestEventBody['event']> = {}): TestEventBody {
  return {
    header: { event_id: 'evt_1', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_1' } },
      message: {
        message_id: 'om_1',
        chat_id: 'oc_1',
        chat_type: 'p2p',
        message_type: 'text',
        content: JSON.stringify({ text: '你好' }),
      },
      ...overrides,
    },
  };
}

function createHandler(): {
  handler: FeishuMessageHandler;
  replyText: ReturnType<typeof vi.fn>;
} {
  const replyText = vi.fn().mockResolvedValue(undefined);
  const messenger: FeishuMessenger = { replyText };
  const handler = new FeishuMessageHandler(messenger, new FeishuEventDeduplicator());
  return { handler, replyText };
}

describe('FeishuMessageHandler', () => {
  it('echoes a text message', async () => {
    const { handler, replyText } = createHandler();

    await handler.handle(createMessageEvent());

    expect(replyText).toHaveBeenCalledWith('om_1', '收到：你好');
  });

  it('processes a duplicate event only once', async () => {
    const { handler, replyText } = createHandler();
    const event = createMessageEvent();

    await handler.handle(event);
    await handler.handle(event);

    expect(replyText).toHaveBeenCalledTimes(1);
  });

  it('ignores messages sent by the bot itself', async () => {
    const { handler, replyText } = createHandler();

    await handler.handle(
      createMessageEvent({ sender: { sender_type: 'app', sender_id: { open_id: 'ou_bot' } } }),
    );

    expect(replyText).not.toHaveBeenCalled();
  });

  it('replies with a fixed message for non-text messages', async () => {
    const { handler, replyText } = createHandler();

    await handler.handle(
      createMessageEvent({
        message: {
          message_id: 'om_2',
          chat_id: 'oc_1',
          chat_type: 'p2p',
          message_type: 'image',
          content: '{"image_key":"img_1"}',
        },
      }),
    );

    expect(replyText).toHaveBeenCalledWith('om_2', '目前只支持文本消息');
  });

  it('ignores events without an event id', async () => {
    const { handler, replyText } = createHandler();

    await handler.handle({ header: {}, event: createMessageEvent().event });

    expect(replyText).not.toHaveBeenCalled();
  });
});
