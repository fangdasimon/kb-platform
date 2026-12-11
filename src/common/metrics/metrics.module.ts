import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

/**
 * A single registry per process, shared by the API controller, HTTP middleware
 * and the worker scrape server. Import this module wherever metrics are used.
 */
@Module({
  imports: [AppConfigModule],
  controllers: [MetricsController],
  providers: [
    {
      provide: MetricsService,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): MetricsService =>
        new MetricsService(config.serviceName),
    },
  ],
  exports: [MetricsService],
})
export class MetricsModule {}
