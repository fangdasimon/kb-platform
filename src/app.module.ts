import { Module } from '@nestjs/common';

import { ShutdownService } from './common/shutdown.service';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [AppConfigModule, HealthModule],
  providers: [ShutdownService],
})
export class AppModule {}
