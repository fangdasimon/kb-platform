import { Module } from '@nestjs/common';

import { ShutdownService } from './common/shutdown.service';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './health/health.module';
import { ChannelModule } from './modules/channel/channel.module';

@Module({
  imports: [AppConfigModule, ChannelModule, HealthModule],
  providers: [ShutdownService],
})
export class AppModule {}
