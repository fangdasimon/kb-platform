import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import {
  DOCUMENT_PARSER,
  type DocumentParser,
} from '../../infrastructure/parser/document-parser.port';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../../infrastructure/storage/object-storage.port';
import { chunkMarkdownParentChild } from './chunker/parent-child-chunker';
import {
  assertDocumentSize,
  assertPageLimit,
  computeContentMd5,
  DocumentValidationError,
  parsePageCount,
} from './document-validation';
import { INGEST_REPOSITORY, type IngestRepository, type NewChunkRow } from './ingest.repository';

const CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  md: 'text/markdown',
  txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export interface IngestInput {
  kbId: string;
  title?: string;
  fileName: string;
  fileType: string;
  buffer: Buffer;
  classification: number;
  aclGroupIds?: string[];
}

export interface IngestResult {
  documentId: string;
  chunkCount: number;
  storageKey: string;
}

function sanitizeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'document';
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
  return safe || 'document';
}

@Injectable()
export class IngestService {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(DOCUMENT_PARSER) private readonly parser: DocumentParser,
    @Inject(INGEST_REPOSITORY) private readonly repository: IngestRepository,
  ) {}

  async ingest(input: IngestInput): Promise<IngestResult> {
    if (!input.kbId) {
      throw new Error('kbId is required');
    }
    if (!input.fileName || !input.fileType) {
      throw new Error('fileName and fileType are required');
    }
    if (input.buffer.length === 0) {
      throw new Error('Document buffer is empty');
    }
    if (
      !Number.isInteger(input.classification) ||
      input.classification < 0 ||
      input.classification > 2
    ) {
      throw new Error('classification must be an integer between 0 and 2');
    }

    assertDocumentSize(input.buffer.length);
    const contentMd5 = computeContentMd5(input.buffer);
    const existing = await this.repository.findByKbAndMd5(input.kbId, contentMd5);
    if (existing) {
      throw new DocumentValidationError(
        'DUPLICATE',
        `document already exists in this knowledge base: ${existing.id}`,
        existing.id,
      );
    }

    const documentId = randomUUID();
    const storageKey = `documents/${documentId}/${sanitizeFileName(input.fileName)}`;
    const aclGroupIds = input.aclGroupIds ?? [];
    const contentType = CONTENT_TYPES[input.fileType.toLowerCase()] ?? 'application/octet-stream';

    await this.storage.upload(storageKey, input.buffer, contentType);

    const chunks: NewChunkRow[] = [];

    try {
      const parsed = await this.parser.parse({
        buffer: input.buffer,
        fileName: input.fileName,
        fileType: input.fileType,
        requestId: documentId,
      });

      if (parsed.markdown.trim().length === 0) {
        throw new Error('Parsed document is empty');
      }

      const pageCount = parsePageCount(parsed.metadata);
      assertPageLimit(pageCount);

      const parents = chunkMarkdownParentChild(parsed.markdown);
      for (const parent of parents) {
        const parentIndex = chunks.length;
        chunks.push({ content: parent.content, parentIndex: null });
        for (const child of parent.children) {
          chunks.push({ content: child.content, parentIndex });
        }
      }

      if (chunks.length === 0) {
        throw new Error('Parsed document produced no chunks');
      }

      await this.repository.createDocumentWithChunks({
        document: {
          id: documentId,
          kbId: input.kbId,
          title: input.title?.trim() || input.fileName,
          sourceUri: storageKey,
          classification: input.classification,
          aclGroupIds,
          contentMd5,
          sizeBytes: BigInt(input.buffer.length),
          pageCount,
        },
        chunks,
      });
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => undefined);

      // The partial unique index is the last line of defence against two
      // concurrent uploads of the same bytes.
      if (isDuplicateViolation(error)) {
        const duplicate = await this.repository.findByKbAndMd5(input.kbId, contentMd5);
        throw new DocumentValidationError(
          'DUPLICATE',
          `document already exists in this knowledge base: ${duplicate?.id ?? 'unknown'}`,
          duplicate?.id,
        );
      }
      throw error;
    }

    return {
      documentId,
      chunkCount: chunks.filter((chunk) => chunk.parentIndex !== null).length,
      storageKey,
    };
  }
}

function isDuplicateViolation(error: unknown): boolean {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    (error as { code?: unknown }).code !== 'P2002'
  ) {
    return false;
  }

  const target = (error as { meta?: { target?: unknown } }).meta?.target;
  if (target === undefined) {
    return true;
  }
  const text = Array.isArray(target)
    ? target.map((part) => (typeof part === 'string' ? part : '')).join(',')
    : typeof target === 'string'
      ? target
      : '';
  return text.includes('content_md5') || text.includes('uq_documents_kb_md5');
}
