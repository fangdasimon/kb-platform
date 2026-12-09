import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { DocreaderClient } from './docreader.client';
import { DOCUMENT_PARSER } from './document-parser.port';

@Module({
  imports: [AppConfigModule],
  providers: [{ provide: DOCUMENT_PARSER, useClass: DocreaderClient }],
  exports: [DOCUMENT_PARSER],
})
export class DocreaderModule {}
