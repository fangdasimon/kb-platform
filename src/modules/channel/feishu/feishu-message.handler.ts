import { Inject, Injectable, Logger } from '@nestjs/common';

import { QaService, UnknownEmployeeError } from '../../qa/qa.service';
import { FeishuEventDeduplicator } from './event-deduplicator';
import { FEISHU_MESSENGER, type FeishuMessenger } from './feishu.port';

const UNSUPPORTED_MESSAGE = '目前只支持文本消息';
const UNKNOWN_EMPLOYEE_MESSAGE = '未找到你的员工信息，请联系管理员完成组织架构同步。';
const PENDING_MESSAGE = '正在查找公司制度并生成回答…';
const FAILED_MESSAGE = '抱歉，处理失败，请稍后重试。';
const MAX_REPLY_LENGTH = 1800;
const STREAM_UPDATE_INTERVAL_MS = 800;

interface FeishuEventBody {
  header?: { event_id?: string };
  event?: FeishuMessageEvent;
  event_id?: string;
  sender?: FeishuMessageEvent['sender'];
  message?: FeishuMessageEvent['message'];
}

interface FeishuMessageEvent {
  sender?: {
    sender_type?: string;
    sender_id?: { union_id?: string; open_id?: string };
  };
  message?: {
    message_id?: string;
    chat_id?: string;
    message_type?: string;
    content?: string;
  };
}

function parseText(content: string | undefined): string | null {
  if (!content) {
    return null;
  }

  try {
    const parsed = JSON.parse(content) as { text?: unknown };
    if (typeof parsed.text === 'string' && parsed.text.length > 0) {
      return parsed.text;
    }
  } catch {
    return null;
  }

  return null;
}

function truncate(text: string): string {
  if (text.length <= MAX_REPLY_LENGTH) {
    return text;
  }

  const sourcesMarker = '\n\n参考资料：\n';
  const sourcesIndex = text.indexOf(sourcesMarker);
  if (sourcesIndex === -1) {
    return `${text.slice(0, MAX_REPLY_LENGTH)}…`;
  }

  const sources = text.slice(sourcesIndex);
  const bodyLimit = Math.max(0, MAX_REPLY_LENGTH - sources.length - 1);
  return `${text.slice(0, bodyLimit)}…${sources}`;
}

function stripCitationTags(text: string): string {
  return text
    .replace(/<ref\s+id="c\d+"\s*\/>/g, '')
    .replace(/<ref\b[^>]*\/>/g, '')
    .replace(/<ref\b[^>]*$/g, '')
    .trimEnd();
}

@Injectable()
export class FeishuMessageHandler {
  private readonly logger = new Logger(FeishuMessageHandler.name);

  constructor(
    @Inject(FEISHU_MESSENGER) private readonly messenger: FeishuMessenger,
    private readonly deduplicator: FeishuEventDeduplicator,
    private readonly qa: QaService,
  ) {}

  async handle(raw: unknown): Promise<void> {
    const body = raw as FeishuEventBody;
    const event = body.event ?? body;
    const eventId = body.header?.event_id ?? body.event_id;

    if (!eventId) {
      this.logger.warn('Feishu event without event_id ignored');
      return;
    }

    if (!this.deduplicator.markSeen(eventId)) {
      this.logger.log(`Duplicate Feishu event ignored: ${eventId}`);
      return;
    }

    const message = event.message;

    if (!message || !message.chat_id) {
      this.logger.warn(`Feishu event ${eventId} has no chat_id`);
      return;
    }

    const chatId = message.chat_id;

    if (event.sender?.sender_type === 'app') {
      return;
    }

    const text = message.message_type === 'text' ? parseText(message.content) : null;
    if (!text) {
      await this.sendSafely(chatId, UNSUPPORTED_MESSAGE, eventId);
      return;
    }

    const unionId = event.sender?.sender_id?.union_id;
    if (!unionId) {
      this.logger.warn(`Feishu event ${eventId} has no sender union_id`);
      await this.sendSafely(chatId, UNKNOWN_EMPLOYEE_MESSAGE, eventId);
      return;
    }

    let messageId: string;
    try {
      messageId = await this.messenger.sendText(chatId, PENDING_MESSAGE);
    } catch (error) {
      this.logger.error(`Feishu pending message failed for ${eventId}: ${errorMessage(error)}`);
      return;
    }

    const startedAt = Date.now();
    let rawAnswer = '';
    let lastUpdateAt = 0;

    try {
      const answer = await this.qa.answer(
        {
          unionId,
          channel: 'feishu',
          conversationKey: `chat:${chatId}`,
          question: text,
        },
        async (token) => {
          rawAnswer += token;
          if (Date.now() - lastUpdateAt < STREAM_UPDATE_INTERVAL_MS) {
            return;
          }

          lastUpdateAt = Date.now();
          const partial = stripCitationTags(rawAnswer);
          if (partial.length > 0) {
            await this.tryUpdate(messageId, truncate(partial), eventId);
          }
        },
      );

      await this.deliverText(chatId, messageId, answer.answer, eventId);
      this.logger.log(`Answered Feishu event ${eventId} in ${Date.now() - startedAt}ms`);
    } catch (error) {
      if (error instanceof UnknownEmployeeError) {
        await this.deliverText(chatId, messageId, UNKNOWN_EMPLOYEE_MESSAGE, eventId);
        return;
      }

      this.logger.error(`Failed to answer Feishu event ${eventId}: ${errorMessage(error)}`);
      await this.deliverText(chatId, messageId, FAILED_MESSAGE, eventId);
    }
  }

  private async deliverText(
    chatId: string,
    messageId: string,
    text: string,
    eventId: string,
  ): Promise<void> {
    const updated = await this.tryUpdate(messageId, truncate(text), eventId);
    if (!updated) {
      await this.sendSafely(chatId, truncate(text), eventId);
    }
  }

  private async tryUpdate(messageId: string, text: string, eventId: string): Promise<boolean> {
    try {
      await this.messenger.updateText(messageId, text);
      return true;
    } catch (error) {
      this.logger.warn(`Feishu message update failed for ${eventId}: ${errorMessage(error)}`);
      return false;
    }
  }

  private async sendSafely(chatId: string, text: string, eventId: string): Promise<void> {
    try {
      await this.messenger.sendText(chatId, text);
    } catch (error) {
      this.logger.error(`Feishu message send failed for ${eventId}: ${errorMessage(error)}`);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
