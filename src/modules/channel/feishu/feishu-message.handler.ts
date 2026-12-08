import { Inject, Injectable, Logger } from '@nestjs/common';

import { FeishuEventDeduplicator } from './event-deduplicator';
import { FEISHU_MESSENGER, type FeishuMessenger } from './feishu.port';

const UNSUPPORTED_MESSAGE = '目前只支持文本消息';
const ECHO_PREFIX = '收到：';
const MAX_ECHO_LENGTH = 200;

interface FeishuEventBody {
  header?: { event_id?: string };
  event?: FeishuMessageEvent;
  event_id?: string;
  sender?: FeishuMessageEvent['sender'];
  message?: FeishuMessageEvent['message'];
}

interface FeishuMessageEvent {
  sender?: { sender_type?: string };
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

@Injectable()
export class FeishuMessageHandler {
  private readonly logger = new Logger(FeishuMessageHandler.name);

  constructor(
    @Inject(FEISHU_MESSENGER) private readonly messenger: FeishuMessenger,
    private readonly deduplicator: FeishuEventDeduplicator,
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
    const reply = text ? `${ECHO_PREFIX}${text.slice(0, MAX_ECHO_LENGTH)}` : UNSUPPORTED_MESSAGE;
    const startedAt = Date.now();

    try {
      await this.messenger.sendText(chatId, reply);
      this.logger.log(`Echoed Feishu event ${eventId} in ${Date.now() - startedAt}ms`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to echo Feishu event ${eventId}: ${detail}`);
    }
  }
}
