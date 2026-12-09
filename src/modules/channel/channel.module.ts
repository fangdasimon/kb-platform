import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { QaModule } from '../qa/qa.module';
import { FeishuEventDeduplicator } from './feishu/event-deduplicator';
import { FEISHU_MESSENGER } from './feishu/feishu.port';
import { FeishuApiService } from './feishu/feishu-api.service';
import { FeishuMessageHandler } from './feishu/feishu-message.handler';
import { FeishuWsService } from './feishu/feishu-ws.service';

@Module({
  imports: [AppConfigModule, QaModule],
  providers: [
    FeishuEventDeduplicator,
    FeishuMessageHandler,
    FeishuWsService,
    { provide: FEISHU_MESSENGER, useClass: FeishuApiService },
  ],
})
export class ChannelModule {}
