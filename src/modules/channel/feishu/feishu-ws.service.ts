import * as lark from '@larksuiteoapi/node-sdk';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import { FeishuMessageHandler } from './feishu-message.handler';
import { SafeFeishuSdkLogger } from './feishu-sdk-logger';

@Injectable()
export class FeishuWsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FeishuWsService.name);
  private wsClient?: lark.WSClient;

  constructor(
    private readonly config: AppConfigService,
    private readonly handler: FeishuMessageHandler,
  ) {}

  onModuleInit(): void {
    if (!this.config.feishuEnabled) {
      this.logger.log('Feishu channel disabled');
      return;
    }

    if (this.config.feishuBotMode !== 'websocket') {
      this.logger.warn(`FEISHU_BOT_MODE=${this.config.feishuBotMode} is not implemented`);
      return;
    }

    const eventDispatcher = new lark.EventDispatcher({}).register({
      'im.message.receive_v1': (data: unknown) => this.handler.handle(data),
    });

    this.wsClient = new lark.WSClient({
      appId: this.config.feishuAppId,
      appSecret: this.config.feishuAppSecret,
      logger: new SafeFeishuSdkLogger(),
      loggerLevel: lark.LoggerLevel.warn,
      autoReconnect: true,
      handshakeTimeoutMs: 10_000,
      onReady: () => this.logger.log('Feishu WS ready'),
      onError: (error) => this.logger.error(`Feishu WS failed: ${error.message}`),
      onReconnecting: () => this.logger.warn('Feishu WS reconnecting'),
      onReconnected: () => this.logger.log('Feishu WS reconnected'),
    });

    try {
      void this.wsClient.start({ eventDispatcher }).catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        this.logger.error(`Feishu WS start failed: ${detail}`);
      });
      this.logger.log('Feishu WS client starting');
    } catch (error) {
      this.logger.error(
        'Failed to start Feishu WS client',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  onModuleDestroy(): void {
    this.wsClient?.close();
  }
}
