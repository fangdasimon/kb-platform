import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { OpenAiRerankProvider } from './openai-rerank.provider';
import { RERANK_PROVIDER } from './rerank-provider.port';

@Module({
  imports: [AppConfigModule],
  providers: [{ provide: RERANK_PROVIDER, useClass: OpenAiRerankProvider }],
  exports: [RERANK_PROVIDER],
})
export class RerankModule {}
