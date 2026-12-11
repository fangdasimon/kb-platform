import { describe, expect, it, vi } from 'vitest';

import { currentEntryPoint, currentRequestId } from '../../../common/logging/request-context';
import { QaService, UnknownEmployeeError } from '../../qa/qa.service';
import { FeishuEventDeduplicator } from './event-deduplicator';
import type { FeishuMessenger } from './feishu.port';
import { FeishuMessageHandler } from './feishu-message.handler';

const FINAL_ANSWER = '年假 5 天[1]\n\n参考资料：\n1. 《员工手册》';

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
  const answer = vi.fn().mockImplementation(
    answerImplementation ??
      (() =>
        Promise.resolve({
          answer: FINAL_ANSWER,
          references: [],
        })),
  );
  const messenger: FeishuMessenger = { sendText };
  const qa = { answer } as unknown as QaService;
  const handler = new FeishuMessageHandler(messenger, new FeishuEventDeduplicator(), qa);

  return { handler, sendText, answer };
}

describe('FeishuMessageHandler', () => {
  it('acknowledges immediately, then sends the cited answer as a separate message', async () => {
    const { handler, sendText, answer } = createHandler();

    await handler.handle(createMessageEvent());

    expect(answer).toHaveBeenCalledWith({
      unionId: 'on_1',
      channel: 'feishu',
      conversationKey: 'chat:oc_1',
      question: '年假有几天',
    });
    expect(sendText).toHaveBeenNthCalledWith(1, 'oc_1', expect.stringContaining('已收到'));
    expect(sendText).toHaveBeenNthCalledWith(2, 'oc_1', FINAL_ANSWER);
    expect(sendText).toHaveBeenCalledTimes(2);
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
    const { handler, sendText } = createHandler(() => {
      throw new UnknownEmployeeError();
    });

    await handler.handle(createMessageEvent());

    expect(sendText).toHaveBeenLastCalledWith(
      'oc_1',
      expect.stringContaining('未找到你的员工信息'),
    );
  });

  it('reports a generic failure without throwing', async () => {
    const { handler, sendText } = createHandler(() => {
      throw new Error('model down');
    });

    await expect(handler.handle(createMessageEvent())).resolves.toBeUndefined();
    expect(sendText).toHaveBeenLastCalledWith('oc_1', expect.stringContaining('处理失败'));
  });

  it('still sends the final answer when the acknowledgement fails', async () => {
    const { handler, sendText, answer } = createHandler();
    sendText.mockRejectedValueOnce(new Error('network down')).mockResolvedValue('om_reply_2');

    await expect(handler.handle(createMessageEvent())).resolves.toBeUndefined();
    expect(answer).toHaveBeenCalledTimes(1);
    expect(sendText).toHaveBeenCalledTimes(2);
    expect(sendText).toHaveBeenLastCalledWith('oc_1', FINAL_ANSWER);
  });

  it('keeps the sources block when truncating a long answer', async () => {
    const longAnswer = `年假${'啊'.repeat(2500)}\n\n参考资料：\n1. 《员工手册》`;
    const { handler, sendText } = createHandler(() =>
      Promise.resolve({ answer: longAnswer, references: [] }),
    );

    await handler.handle(createMessageEvent());

    const final = sendText.mock.calls.at(-1)?.[1] as string;
    expect(final).toContain('参考资料：');
    expect(final).toContain('《员工手册》');
    expect(final.length).toBeLessThan(longAnswer.length);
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

  it('answers an event under the event id as request id', async () => {
    const seen: Array<{ requestId?: string; entryPoint?: string }> = [];
    const { handler } = createHandler(() => {
      seen.push({ requestId: currentRequestId(), entryPoint: currentEntryPoint() });
      return Promise.resolve({ answer: FINAL_ANSWER, references: [] });
    });
    const event = createMessageEvent();
    event.header.event_id = 'evt_feishu_1234';

    await handler.handle(event);

    expect(seen).toEqual([{ requestId: 'evt_feishu_1234', entryPoint: 'feishu' }]);
  });
});
