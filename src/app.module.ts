import { Module } from '@nestjs/common';

import { RateLimitModule } from './common/http/rate-limit.module';
import { LoggingModule } from './common/logging/logging.module';
import { MetricsModule } from './common/metrics/metrics.module';
import { ShutdownService } from './common/shutdown.service';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './health/health.module';
import { AdminModule } from './modules/admin/admin.module';
import { ChannelModule } from './modules/channel/channel.module';
import { IngestModule } from './modules/ingest/ingest.module';
import { QaModule } from './modules/qa/qa.module';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule.forRoot('api'),
    MetricsModule,
    RateLimitModule,
    ChannelModule,
    QaModule,
    IngestModule,
    AdminModule,
    HealthModule,
  ],
  providers: [ShutdownService],
})
export class AppModule {}
