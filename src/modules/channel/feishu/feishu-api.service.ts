import * as lark from '@larksuiteoapi/node-sdk';
import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { FeishuMessenger } from './feishu.port';

@Injectable()
export class FeishuApiService implements FeishuMessenger {
  private readonly client: lark.Client;

  constructor(config: AppConfigService) {
    this.client = new lark.Client({
      appId: config.feishuAppId,
      appSecret: config.feishuAppSecret,
      loggerLevel: lark.LoggerLevel.error,
    });
  }

  async replyText(messageId: string, text: string): Promise<void> {
    await this.client.im.message.reply({
      path: { message_id: messageId },
      data: {
        content: JSON.stringify({ text }),
        msg_type: 'text',
      },
    });
  }
}
