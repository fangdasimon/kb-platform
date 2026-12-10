import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { type AuthenticatedRequest, EmployeeAuthGuard } from '../auth/employee-auth.guard';
import { KbAdminError } from './kb-admin.errors';
import { type PermissionPreviewDto, PermissionPreviewService } from './permission-preview.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UNION_ID_LENGTH = 200;

@Controller('admin/permissions')
@UseGuards(EmployeeAuthGuard)
export class PermissionPreviewController {
  constructor(private readonly preview: PermissionPreviewService) {}

  @Get('preview')
  async getPreview(
    @Query('unionId') unionId: string | undefined,
    @Query('documentId') documentId: string | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<PermissionPreviewDto> {
    const normalizedUnionId = unionId?.trim() ?? '';
    if (normalizedUnionId.length === 0 || normalizedUnionId.length > MAX_UNION_ID_LENGTH) {
      throw new BadRequestException(
        envelope('INVALID_UNION_ID', `unionId must be 1..${MAX_UNION_ID_LENGTH} characters`),
      );
    }
    if (!documentId || !UUID_PATTERN.test(documentId)) {
      throw new BadRequestException(envelope('INVALID_DOCUMENT_ID', 'documentId must be a UUID'));
    }

    try {
      return await this.preview.preview(request.access!, normalizedUnionId, documentId);
    } catch (error) {
      throw mapPreviewError(error);
    }
  }
}

function mapPreviewError(error: unknown): unknown {
  if (!(error instanceof KbAdminError)) {
    return error;
  }

  const body = envelope(error.code, error.message);
  if (error.code === 'FORBIDDEN') {
    return new ForbiddenException(body);
  }
  if (error.code === 'DOCUMENT_NOT_FOUND') {
    return new NotFoundException(body);
  }
  return new BadRequestException(body);
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
