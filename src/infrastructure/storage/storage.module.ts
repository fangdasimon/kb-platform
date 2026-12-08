import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { OBJECT_STORAGE } from './object-storage.port';
import { S3StorageService } from './s3-storage.service';

@Module({
  imports: [AppConfigModule],
  providers: [{ provide: OBJECT_STORAGE, useClass: S3StorageService }],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
