import type { IncomingMessage } from 'node:http';

import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpException,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Req,
  RequestTimeoutException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common';

import { AdminAccessService } from '../admin/admin-access.service';
import { AuditService } from '../audit/audit.service';
import { type AuthenticatedRequest, EmployeeAuthGuard } from '../auth/employee-auth.guard';
import { DocumentStatusService } from './document-status.service';
import { DocumentUploadService } from './document-upload.service';
import { DocumentValidationError, MAX_DOCUMENT_SIZE_BYTES } from './document-validation';
import { UploadPolicyError } from './upload-policy';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPPORTED_FILE_TYPES = new Set(['pdf', 'md', 'txt', 'docx']);
const BODY_TIMEOUT_MS = 30_000;
const OCTET_STREAM = 'application/octet-stream';

@Controller('documents')
@UseGuards(EmployeeAuthGuard)
export class IngestController {
  constructor(
    private readonly uploadService: DocumentUploadService,
    private readonly statusService: DocumentStatusService,
    private readonly adminAccess: AdminAccessService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  async upload(
    @Req() request: AuthenticatedRequest,
    @Headers() headers: Record<string, string | undefined>,
  ): Promise<{ documentId: string; taskId: string }> {
    const contentType = (headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (contentType !== OCTET_STREAM) {
      throw new UnsupportedMediaTypeException(
        envelope('UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/octet-stream'),
      );
    }

    const kbId = requiredHeader(headers, 'x-kb-id');
    if (!UUID_PATTERN.test(kbId)) {
      throw new BadRequestException(envelope('INVALID_KB_ID', 'x-kb-id must be a UUID'));
    }

    const fileName = decodeHeader(headers, 'x-file-name');
    const fileType = (headers['x-file-type'] ?? extensionOf(fileName)).toLowerCase();
    if (!SUPPORTED_FILE_TYPES.has(fileType)) {
      throw new BadRequestException(
        envelope('UNSUPPORTED_FILE_TYPE', `unsupported file type: ${fileType || '(empty)'}`),
      );
    }

    const classificationHeader = headers['x-classification'];
    if (classificationHeader !== undefined && classificationHeader.trim() === '') {
      throw new BadRequestException(
        envelope('INVALID_CLASSIFICATION', 'x-classification must be 0, 1 or 2'),
      );
    }
    const classification = Number(classificationHeader ?? '1');
    if (!Number.isInteger(classification) || classification < 0 || classification > 2) {
      throw new BadRequestException(
        envelope('INVALID_CLASSIFICATION', 'x-classification must be 0, 1 or 2'),
      );
    }
    const aclGroupIds = parseAclGroupIds(headers['x-acl-group-ids']);

    const contentLength = Number(headers['content-length'] ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_DOCUMENT_SIZE_BYTES) {
      throw tooLarge();
    }

    try {
      const buffer = await readBody(request);
      if (buffer.length === 0) {
        throw new BadRequestException(envelope('EMPTY_BODY', 'request body is empty'));
      }

      return await this.uploadService.upload(
        {
          kbId,
          title: headers['x-title'] ? decodeHeader(headers, 'x-title') : undefined,
          fileName,
          fileType,
          buffer,
          classification,
          aclGroupIds,
        },
        request.access!,
      );
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw mapUploadError(error);
    }
  }

  @Get(':id')
  async status(
    @Param('id') documentId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<unknown> {
    if (!UUID_PATTERN.test(documentId)) {
      throw new BadRequestException(envelope('INVALID_DOCUMENT_ID', 'document id must be a UUID'));
    }
    const status = await this.statusService.getStatus(documentId);
    if (!status) {
      throw new NotFoundException(envelope('NOT_FOUND', 'document not found'));
    }

    const ownerDeptPath = await this.statusService.getKbOwnerPath(documentId);
    if (
      !ownerDeptPath ||
      !this.adminAccess.canManageKnowledgeBase(request.access!, ownerDeptPath)
    ) {
      await this.audit.record({
        actorId: request.access!.employeeId,
        action: 'document.status',
        resourceType: 'document',
        resourceId: documentId,
        result: 'denied',
        reason: 'FORBIDDEN',
      });
      throw new ForbiddenException(
        envelope(
          'FORBIDDEN',
          'platform admin or a knowledge admin of the owner department is required',
        ),
      );
    }
    return status;
  }
}

function envelope(code: string, message: string, documentId?: string) {
  return { error: { code, message, document_id: documentId } };
}

function requiredHeader(headers: Record<string, string | undefined>, name: string): string {
  const value = headers[name];
  if (!value) {
    throw new BadRequestException(envelope('MISSING_HEADER', `${name} is required`));
  }
  return value;
}

function decodeHeader(headers: Record<string, string | undefined>, name: string): string {
  const value = requiredHeader(headers, name);
  try {
    return decodeURIComponent(value);
  } catch {
    throw new BadRequestException(envelope('INVALID_HEADER', `${name} must be URL-encoded`));
  }
}

function extensionOf(fileName: string): string {
  return fileName.split('.').pop()?.toLowerCase() ?? '';
}

function parseAclGroupIds(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException(envelope('INVALID_ACL', 'x-acl-group-ids must be a JSON array'));
  }
  if (
    !Array.isArray(parsed) ||
    !parsed.every((value) => typeof value === 'string' && UUID_PATTERN.test(value))
  ) {
    throw new BadRequestException(
      envelope('INVALID_ACL', 'x-acl-group-ids must be a JSON array of UUIDs'),
    );
  }
  return parsed as string[];
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (error?: HttpException, buffer?: Buffer) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      request.removeListener('data', onData);
      request.removeListener('end', onEnd);
      request.removeListener('aborted', onAborted);
      request.removeListener('error', onError);
      if (error) {
        reject(error);
      } else {
        resolve(buffer ?? Buffer.alloc(0));
      }
    };

    const onData = (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_DOCUMENT_SIZE_BYTES) {
        // Stop buffering and drain the rest so Nest can still write a 413.
        request.resume();
        finish(tooLarge());
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => finish(undefined, Buffer.concat(chunks));
    const onAborted = () =>
      finish(new BadRequestException(envelope('REQUEST_ABORTED', 'request was aborted')));
    const onError = () =>
      finish(new BadRequestException(envelope('REQUEST_ERROR', 'request body could not be read')));
    const timer = setTimeout(
      () =>
        finish(
          new RequestTimeoutException(envelope('REQUEST_TIMEOUT', 'request body read timed out')),
        ),
      BODY_TIMEOUT_MS,
    );
    timer.unref?.();

    request.on('data', onData);
    request.on('end', onEnd);
    request.on('aborted', onAborted);
    request.on('error', onError);
  });
}

function tooLarge(): PayloadTooLargeException {
  return new PayloadTooLargeException(
    envelope('TOO_LARGE', `document exceeds the ${MAX_DOCUMENT_SIZE_BYTES} byte limit`),
  );
}

function mapUploadError(error: unknown): unknown {
  if (error instanceof UploadPolicyError) {
    const body = envelope(error.code, error.message);
    if (error.code === 'FORBIDDEN') {
      return new ForbiddenException(body);
    }
    if (error.code === 'INVALID_ACL_GROUP') {
      return new BadRequestException(body);
    }
    return new UnprocessableEntityException(body);
  }
  if (!(error instanceof DocumentValidationError)) {
    return error;
  }

  const body = envelope(error.code, error.message, error.documentId);
  if (error.code === 'DUPLICATE') {
    return new ConflictException(body);
  }
  if (error.code === 'TOO_LARGE') {
    return new PayloadTooLargeException(body);
  }
  if (error.code === 'TOO_MANY_PAGES') {
    return new UnprocessableEntityException(body);
  }
  if (error.code === 'KB_NOT_FOUND') {
    return new NotFoundException(body);
  }
  return error;
}
