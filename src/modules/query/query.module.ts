import { Module } from '@nestjs/common';

import { ChatModule } from '../../infrastructure/model/chat.module';
import { QueryService } from './query.service';

@Module({
  imports: [ChatModule],
  providers: [QueryService],
  exports: [QueryService],
})
export class QueryModule {}
