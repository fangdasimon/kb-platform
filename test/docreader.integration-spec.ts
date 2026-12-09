import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { DocreaderModule } from '../src/infrastructure/parser/docreader.module';
import {
  DOCUMENT_PARSER,
  type DocumentParser,
} from '../src/infrastructure/parser/document-parser.port';

describe('Docreader parser', () => {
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

  it('parses a PDF into non-empty Markdown', async () => {
    const buffer = await readFile(join(process.cwd(), 'test/fixtures/sample.pdf'));

    const result = await parser.parse({
      buffer,
      fileName: 'sample.pdf',
      fileType: 'pdf',
      requestId: 't007-integration',
    });

    expect(result.markdown.trim().length).toBeGreaterThan(0);
    expect(result.markdown).toContain('annual leave');
  });

  it('rejects a corrupt PDF with a docreader error', async () => {
    await expect(
      parser.parse({
        buffer: Buffer.from('not a pdf'),
        fileName: 'corrupt.pdf',
        fileType: 'pdf',
        requestId: 't007-corrupt',
      }),
    ).rejects.toThrow(/docreader returned an error/);
  });
});
