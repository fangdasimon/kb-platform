import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  isValidRequestId,
  newRequestId,
  runWithRequestContext,
} from '../../../common/logging/request-context';
import { QaService, UnknownEmployeeError } from '../../qa/qa.service';
import { FeishuEventDeduplicator } from './event-deduplicator';
import { FEISHU_MESSENGER, type FeishuMessenger } from './feishu.port';

const UNSUPPORTED_MESSAGE = '目前只支持文本消息';
const UNKNOWN_EMPLOYEE_MESSAGE = '未找到你的员工信息，请联系管理员完成组织架构同步。';
const PENDING_MESSAGE = '已收到，正在查询公司制度…';
const FAILED_MESSAGE = '抱歉，处理失败，请稍后重试。';
const MAX_REPLY_LENGTH = 1800;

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

  // Keep the trailing sources block intact when trimming long answers so the
  // user still sees at least one citation.
  const sourcesIndex = text.indexOf('\n\n参考资料');
  if (sourcesIndex === -1) {
    return `${text.slice(0, MAX_REPLY_LENGTH)}…`;
  }

  const sources = text.slice(sourcesIndex);
  const bodyLimit = Math.max(0, MAX_REPLY_LENGTH - sources.length - 1);
  return `${text.slice(0, bodyLimit)}…${sources}`;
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
    const eventId = body.header?.event_id ?? body.event_id;

    if (!eventId) {
      this.logger.warn('Feishu event without event_id ignored');
      return;
    }

    // The event id is the natural correlation id for this run; the entry point
    // is stamped once here so QA/retrieval logs inherit both fields.
    const requestId = isValidRequestId(eventId) ? eventId : newRequestId();
    await runWithRequestContext({ requestId, entryPoint: 'feishu' }, () =>
      this.handleEvent(body, eventId),
    );
  }

  private async handleEvent(body: FeishuEventBody, eventId: string): Promise<void> {
    const event = body.event ?? body;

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

    try {
      await this.messenger.sendText(chatId, PENDING_MESSAGE);
    } catch (error) {
      // Best effort: a missing acknowledgement must not suppress the answer.
      this.logger.warn(`Feishu acknowledgement failed for ${eventId}: ${errorMessage(error)}`);
    }

    const startedAt = Date.now();

    try {
      const answer = await this.qa.answer({
        unionId,
        channel: 'feishu',
        conversationKey: `chat:${chatId}`,
        question: text,
      });

      await this.sendSafely(chatId, truncate(answer.answer), eventId);
      const durationMs = Date.now() - startedAt;
      this.logger.log(
        {
          event: 'feishu_answer_completed',
          eventId,
          durationMs,
          referenceCount: answer.references.length,
        },
        `Answered Feishu event ${eventId} in ${durationMs}ms`,
      );
    } catch (error) {
      if (error instanceof UnknownEmployeeError) {
        await this.sendSafely(chatId, UNKNOWN_EMPLOYEE_MESSAGE, eventId);
        return;
      }

      this.logger.error(`Failed to answer Feishu event ${eventId}: ${errorMessage(error)}`);
      await this.sendSafely(chatId, FAILED_MESSAGE, eventId);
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
