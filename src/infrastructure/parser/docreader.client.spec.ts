import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../../config/app-config.module';
import { DocreaderModule } from './docreader.module';
import { DOCUMENT_PARSER, type DocumentParser } from './document-parser.port';

describe('DocreaderClient input validation', () => {
  let moduleRef: TestingModule;
  let parser: DocumentParser;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DocreaderModule],
    }).compile();
    parser = moduleRef.get<DocumentParser>(DOCUMENT_PARSER);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it('rejects an empty buffer before the RPC', async () => {
    await expect(
      parser.parse({ buffer: Buffer.alloc(0), fileName: 'x.pdf', fileType: 'pdf' }),
    ).rejects.toThrow(/empty/);
  });

  it('rejects a missing file name before the RPC', async () => {
    await expect(
      parser.parse({ buffer: Buffer.from('x'), fileName: '', fileType: 'pdf' }),
    ).rejects.toThrow(/fileName and fileType/);
  });

  it('rejects a missing file type before the RPC', async () => {
    await expect(
      parser.parse({ buffer: Buffer.from('x'), fileName: 'x.pdf', fileType: '' }),
    ).rejects.toThrow(/fileName and fileType/);
  });
});
