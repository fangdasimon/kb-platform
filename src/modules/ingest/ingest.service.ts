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

    const documentId = randomUUID();
    const storageKey = `documents/${documentId}/${sanitizeFileName(input.fileName)}`;
    const aclGroupIds = input.aclGroupIds ?? [];
    const contentType = CONTENT_TYPES[input.fileType.toLowerCase()] ?? 'application/octet-stream';

    await this.storage.upload(storageKey, input.buffer, contentType);

    const parsed = await this.parser.parse({
      buffer: input.buffer,
      fileName: input.fileName,
      fileType: input.fileType,
      requestId: documentId,
    });

    if (parsed.markdown.trim().length === 0) {
      throw new Error('Parsed document is empty');
    }

    const parents = chunkMarkdownParentChild(parsed.markdown);
    const chunks: NewChunkRow[] = [];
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
      },
      chunks,
    });

    return {
      documentId,
      chunkCount: chunks.filter((chunk) => chunk.parentIndex !== null).length,
      storageKey,
    };
  }
}
