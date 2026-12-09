import * as lark from '@larksuiteoapi/node-sdk';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { FeishuMessenger } from './feishu.port';
import { SafeFeishuSdkLogger } from './feishu-sdk-logger';

@Injectable()
export class FeishuApiService implements FeishuMessenger, OnModuleInit {
  private readonly logger = new Logger(FeishuApiService.name);
  private readonly client: lark.Client;
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly enabled: boolean;

  constructor(config: AppConfigService) {
    this.appId = config.feishuAppId;
    this.appSecret = config.feishuAppSecret;
    this.enabled = config.feishuEnabled;
    this.client = new lark.Client({
      appId: this.appId,
      appSecret: this.appSecret,
      logger: new SafeFeishuSdkLogger(),
      loggerLevel: lark.LoggerLevel.warn,
    });
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) {
      return;
    }

    const startedAt = Date.now();
    try {
      await this.client.auth.tenantAccessToken.internal({
        data: { app_id: this.appId, app_secret: this.appSecret },
      });
      this.logger.log(`Feishu tenant token warmed in ${Date.now() - startedAt}ms`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to warm Feishu tenant token: ${detail}`);
    }
  }

  async sendText(chatId: string, text: string): Promise<string> {
    const response = await this.client.im.message.create({
      params: { receive_id_type: 'chat_id' },
      data: {
        receive_id: chatId,
        content: JSON.stringify({ text }),
        msg_type: 'text',
      },
    });

    const messageId = response.data?.message_id;
    if (!messageId) {
      throw new Error('Feishu send did not return a message id');
    }

    return messageId;
  }

  async updateText(messageId: string, text: string): Promise<void> {
    await this.client.im.message.update({
      path: { message_id: messageId },
      data: {
        msg_type: 'text',
        content: JSON.stringify({ text }),
      },
    });
  }
}
