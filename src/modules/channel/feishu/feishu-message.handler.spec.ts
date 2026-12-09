import { describe, expect, it, vi } from 'vitest';

import { QaService, UnknownEmployeeError } from '../../qa/qa.service';
import { FeishuEventDeduplicator } from './event-deduplicator';
import type { FeishuMessenger } from './feishu.port';
import { FeishuMessageHandler } from './feishu-message.handler';

interface TestEventBody {
  header: { event_id?: string; event_type?: string };
  event: {
    sender?: {
      sender_type?: string;
      sender_id?: { open_id?: string; union_id?: string };
    };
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
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_1', union_id: 'on_1' } },
      message: {
        message_id: 'om_1',
        chat_id: 'oc_1',
        chat_type: 'p2p',
        message_type: 'text',
        content: JSON.stringify({ text: '年假有几天' }),
      },
      ...overrides,
    },
  };
}

function createHandler(answerImplementation?: (...args: unknown[]) => Promise<unknown>) {
  const sendText = vi.fn().mockResolvedValue('om_reply_1');
  const updateText = vi.fn().mockResolvedValue(undefined);
  const answer = vi.fn().mockImplementation(
    answerImplementation ??
      ((_request: unknown, onToken: (token: string) => void) => {
        onToken('年假');
        onToken(' 5 天');
        return Promise.resolve({
          answer: '年假 5 天[1]\n\n参考资料：\n1. 《员工手册》',
          references: [],
        });
      }),
  );
  const messenger: FeishuMessenger = { sendText, updateText };
  const qa = { answer } as unknown as QaService;
  const handler = new FeishuMessageHandler(messenger, new FeishuEventDeduplicator(), qa);

  return { handler, sendText, updateText, answer };
}

describe('FeishuMessageHandler', () => {
  it('answers a text message and updates the reply with the final answer', async () => {
    const { handler, sendText, updateText, answer } = createHandler();

    await handler.handle(createMessageEvent());

    expect(answer).toHaveBeenCalledWith(
      {
        unionId: 'on_1',
        channel: 'feishu',
        conversationKey: 'chat:oc_1',
        question: '年假有几天',
      },
      expect.any(Function),
    );
    expect(sendText).toHaveBeenCalledWith('oc_1', expect.stringContaining('正在查找'));
    expect(updateText).toHaveBeenCalled();
    expect(updateText).toHaveBeenLastCalledWith(
      'om_reply_1',
      '年假 5 天[1]\n\n参考资料：\n1. 《员工手册》',
    );
  });

  it('processes a duplicate event only once', async () => {
    const { handler, answer } = createHandler();
    const event = createMessageEvent();

    await handler.handle(event);
    await handler.handle(event);

    expect(answer).toHaveBeenCalledTimes(1);
  });

  it('ignores messages sent by the bot itself', async () => {
    const { handler, answer, sendText } = createHandler();

    await handler.handle(
      createMessageEvent({
        sender: {
          sender_type: 'app',
          sender_id: { open_id: 'ou_bot', union_id: 'on_bot' },
        },
      }),
    );

    expect(answer).not.toHaveBeenCalled();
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

  it('asks unknown employees to sync their identity', async () => {
    const { handler, updateText } = createHandler(() => {
      throw new UnknownEmployeeError();
    });

    await handler.handle(createMessageEvent());

    expect(updateText).toHaveBeenLastCalledWith(
      'om_reply_1',
      expect.stringContaining('未找到你的员工信息'),
    );
  });

  it('reports a generic failure without throwing', async () => {
    const { handler, updateText } = createHandler(() => {
      throw new Error('model down');
    });

    await expect(handler.handle(createMessageEvent())).resolves.toBeUndefined();
    expect(updateText).toHaveBeenLastCalledWith('om_reply_1', expect.stringContaining('处理失败'));
  });

  it('does not throw when pending delivery fails', async () => {
    const { handler, sendText } = createHandler();
    sendText.mockRejectedValue(new Error('network down'));

    await expect(handler.handle(createMessageEvent())).resolves.toBeUndefined();
    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it('keeps the sources block when truncating a long answer', async () => {
    const longAnswer = `年假${'啊'.repeat(2500)}\n\n参考资料：\n1. 《员工手册》`;
    const { handler, updateText } = createHandler(() =>
      Promise.resolve({ answer: longAnswer, references: [] }),
    );

    await handler.handle(createMessageEvent());

    const final = updateText.mock.calls.at(-1)?.[1] as string;
    expect(final).toContain('参考资料：');
    expect(final).toContain('《员工手册》');
    expect(final.length).toBeLessThan(longAnswer.length);
  });

  it('falls back to a new message when editing the pending message fails', async () => {
    const { handler, sendText, updateText } = createHandler();
    updateText.mockRejectedValue(new Error('edit unsupported'));

    await handler.handle(createMessageEvent());

    expect(sendText).toHaveBeenLastCalledWith(
      'oc_1',
      '年假 5 天[1]\n\n参考资料：\n1. 《员工手册》',
    );
  });

  it('ignores events without an event id', async () => {
    const { handler, answer } = createHandler();

    await handler.handle({ header: {}, event: createMessageEvent().event });

    expect(answer).not.toHaveBeenCalled();
  });

  it('rejects senders without a union id', async () => {
    const { handler, sendText } = createHandler();

    await handler.handle(
      createMessageEvent({
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_1' } },
      }),
    );

    expect(sendText).toHaveBeenCalledWith('oc_1', expect.stringContaining('未找到你的员工信息'));
  });
});
