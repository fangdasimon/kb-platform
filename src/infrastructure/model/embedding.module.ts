import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { EMBEDDING_PROVIDER } from './embedding-provider.port';
import { ModelHttpModule } from './model-http.module';
import { OpenAiEmbeddingProvider } from './openai-embedding.provider';

@Module({
  imports: [AppConfigModule, ModelHttpModule],
  providers: [{ provide: EMBEDDING_PROVIDER, useClass: OpenAiEmbeddingProvider }],
  exports: [EMBEDDING_PROVIDER],
})
export class EmbeddingModule {}
