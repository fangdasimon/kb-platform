import { Module } from '@nestjs/common';

import { MetricsModule } from '../../common/metrics/metrics.module';
import { MetricsService } from '../../common/metrics/metrics.service';
import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import { MODEL_HTTP_CLIENT, ModelHttpClient } from '../resilience/model-http.client';

/** Shared resilient HTTP client for chat, embedding and rerank endpoints. */
@Module({
  imports: [AppConfigModule, MetricsModule],
  providers: [
    {
      provide: MODEL_HTTP_CLIENT,
      inject: [AppConfigService, MetricsService],
      useFactory: (config: AppConfigService, metrics: MetricsService): ModelHttpClient =>
        new ModelHttpClient(
          {
            maxAttempts: config.modelMaxAttempts,
            retryBaseMs: config.modelRetryBaseMs,
            retryMaxMs: config.modelRetryMaxMs,
            circuitFailureThreshold: config.modelCircuitFailureThreshold,
            circuitCooldownMs: config.modelCircuitCooldownMs,
            maxConcurrency: config.modelMaxConcurrency,
            queueTimeoutMs: config.modelQueueTimeoutMs,
          },
          metrics,
        ),
    },
  ],
  exports: [MODEL_HTTP_CLIENT],
})
export class ModelHttpModule {}
