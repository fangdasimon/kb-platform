import type { IncomingMessage } from 'node:http';

import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Req,
  UnprocessableEntityException,
} from '@nestjs/common';

import { DocumentStatusService } from './document-status.service';
import { DocumentUploadService } from './document-upload.service';
import { MAX_DOCUMENT_SIZE_BYTES } from './document-validation';
import { DocumentValidationError } from './document-validation';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('documents')
export class IngestController {
  constructor(
    private readonly uploadService: DocumentUploadService,
    private readonly statusService: DocumentStatusService,
  ) {}

  @Post()
  async upload(
    @Req() request: IncomingMessage,
    @Headers() headers: Record<string, string | undefined>,
  ): Promise<{ documentId: string; taskId: string }> {
    const kbId = requiredHeader(headers, 'x-kb-id');
    if (!UUID_PATTERN.test(kbId)) {
      throw new BadRequestException({
        error: { code: 'INVALID_KB_ID', message: 'x-kb-id must be a UUID' },
      });
    }

    const fileName = decodeURIComponent(requiredHeader(headers, 'x-file-name'));
    const fileType = headers['x-file-type'] ?? fileName.split('.').pop()?.toLowerCase() ?? '';
    if (!fileType) {
      throw new BadRequestException({
        error: {
          code: 'INVALID_FILE_TYPE',
          message: 'x-file-type or a file extension is required',
        },
      });
    }

    const classification = Number(headers['x-classification'] ?? '1');
    const aclGroupIds = parseAclGroupIds(headers['x-acl-group-ids']);
    const buffer = await readBody(request);

    try {
      return await this.uploadService.upload({
        kbId,
        title: headers['x-title'] ? decodeURIComponent(headers['x-title']) : undefined,
        fileName,
        fileType,
        buffer,
        classification,
        aclGroupIds,
      });
    } catch (error) {
      throw mapUploadError(error);
    }
  }

  @Get(':id')
  async status(@Param('id') documentId: string) {
    const status = await this.statusService.getStatus(documentId);
    if (!status) {
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'document not found' } });
    }
    return status;
  }
}

function requiredHeader(headers: Record<string, string | undefined>, name: string): string {
  const value = headers[name];
  if (!value) {
    throw new BadRequestException({
      error: { code: 'MISSING_HEADER', message: `${name} is required` },
    });
  }
  return value;
}

function parseAclGroupIds(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException({
      error: { code: 'INVALID_ACL', message: 'x-acl-group-ids must be a JSON array' },
    });
  }
  if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === 'string')) {
    throw new BadRequestException({
      error: { code: 'INVALID_ACL', message: 'x-acl-group-ids must be a JSON array of UUIDs' },
    });
  }
  return parsed;
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    request.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_DOCUMENT_SIZE_BYTES) {
        reject(
          new DocumentValidationError(
            'TOO_LARGE',
            `document exceeds the ${MAX_DOCUMENT_SIZE_BYTES} byte limit`,
          ),
        );
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function mapUploadError(error: unknown): unknown {
  if (!(error instanceof DocumentValidationError)) {
    return error;
  }

  const envelope = {
    error: { code: error.code, message: error.message, document_id: error.documentId },
  };
  if (error.code === 'DUPLICATE') {
    return new ConflictException(envelope);
  }
  if (error.code === 'TOO_LARGE') {
    return new PayloadTooLargeException(envelope);
  }
  if (error.code === 'TOO_MANY_PAGES') {
    return new UnprocessableEntityException(envelope);
  }
  return error;
}
