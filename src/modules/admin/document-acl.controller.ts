import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';

import { type AuthenticatedRequest, EmployeeAuthGuard } from '../auth/employee-auth.guard';
import { DocumentAclError } from './document-acl.errors';
import { type DocumentAclDto, DocumentAclService } from './document-acl.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('admin/documents')
@UseGuards(EmployeeAuthGuard)
export class DocumentAclController {
  constructor(private readonly documentAcl: DocumentAclService) {}

  @Get(':id/acl')
  async get(
    @Param('id') documentId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<DocumentAclDto> {
    try {
      return await this.documentAcl.getAcl(request.access!, assertUuid(documentId));
    } catch (error) {
      throw mapDocumentAclError(error);
    }
  }

  @Patch(':id/acl')
  async update(
    @Param('id') documentId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<DocumentAclDto> {
    try {
      return await this.documentAcl.updateAcl(
        request.access!,
        assertUuid(documentId),
        parseAclGroupIds(body),
      );
    } catch (error) {
      throw mapDocumentAclError(error);
    }
  }
}

function parseAclGroupIds(body: unknown): string[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(envelope('INVALID_BODY', 'request body must be an object'));
  }
  const value = (body as Record<string, unknown>).aclGroupIds;
  if (!Array.isArray(value) || !value.every((groupId) => typeof groupId === 'string')) {
    throw new BadRequestException(
      envelope('INVALID_BODY', 'aclGroupIds must be an array of UUID strings'),
    );
  }
  return value;
}

function assertUuid(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new BadRequestException(envelope('INVALID_INPUT', 'document id must be a UUID'));
  }
  return value;
}

function mapDocumentAclError(error: unknown): unknown {
  if (!(error instanceof DocumentAclError)) {
    return error;
  }

  const body = envelope(error.code, error.message);
  if (error.code === 'DOCUMENT_NOT_FOUND') {
    return new NotFoundException(body);
  }
  if (error.code === 'FORBIDDEN') {
    return new ForbiddenException(body);
  }
  return new BadRequestException(body);
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
