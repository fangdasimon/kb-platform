import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import { RateLimiter } from './rate-limiter';

export const RATE_LIMITER = Symbol('RATE_LIMITER');

@Module({
  imports: [AppConfigModule],
  providers: [
    {
      provide: RATE_LIMITER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): RateLimiter =>
        new RateLimiter({
          perMinute: config.rateLimitPerMinute,
          burst: config.rateLimitBurst,
          globalPerMinute: config.rateLimitGlobalPerMinute,
        }),
    },
  ],
  exports: [RATE_LIMITER],
})
export class RateLimitModule {}
