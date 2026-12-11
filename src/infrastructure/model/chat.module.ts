import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { CHAT_PROVIDER } from './chat-provider.port';
import { ModelHttpModule } from './model-http.module';
import { OpenAiChatProvider } from './openai-chat.provider';

@Module({
  imports: [AppConfigModule, ModelHttpModule],
  providers: [{ provide: CHAT_PROVIDER, useClass: OpenAiChatProvider }],
  exports: [CHAT_PROVIDER],
})
export class ChatModule {}
