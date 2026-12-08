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
  sendText: ReturnType<typeof vi.fn>;
} {
  const sendText = vi.fn().mockResolvedValue(undefined);
  const messenger: FeishuMessenger = { sendText };
  const handler = new FeishuMessageHandler(messenger, new FeishuEventDeduplicator());
  return { handler, sendText };
}

describe('FeishuMessageHandler', () => {
  it('echoes a text message', async () => {
    const { handler, sendText } = createHandler();

    await handler.handle(createMessageEvent());

    expect(sendText).toHaveBeenCalledWith('oc_1', '收到：你好');
  });

  it('processes a duplicate event only once', async () => {
    const { handler, sendText } = createHandler();
    const event = createMessageEvent();

    await handler.handle(event);
    await handler.handle(event);

    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it('ignores messages sent by the bot itself', async () => {
    const { handler, sendText } = createHandler();

    await handler.handle(
      createMessageEvent({ sender: { sender_type: 'app', sender_id: { open_id: 'ou_bot' } } }),
    );

    expect(sendText).not.toHaveBeenCalled();
  });

  it('replies with a fixed message for non-text messages', async () => {
    const { handler, sendText } = createHandler();

    await handler.handle(
      createMessageEvent({
        message: {
          message_id: 'om_2',
          chat_id: 'oc_2',
          chat_type: 'p2p',
          message_type: 'image',
          content: '{"image_key":"img_1"}',
        },
      }),
    );

    expect(sendText).toHaveBeenCalledWith('oc_2', '目前只支持文本消息');
  });

  it('does not throw when echo delivery fails', async () => {
    const { handler, sendText } = createHandler();
    sendText.mockRejectedValue(new Error('network down'));

    await expect(handler.handle(createMessageEvent())).resolves.toBeUndefined();
    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it('ignores events without an event id', async () => {
    const { handler, sendText } = createHandler();

    await handler.handle({ header: {}, event: createMessageEvent().event });

    expect(sendText).not.toHaveBeenCalled();
  });
});
