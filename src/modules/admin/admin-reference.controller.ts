import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';

import { type AuthenticatedRequest, EmployeeAuthGuard } from '../auth/employee-auth.guard';
import type { AclGroupDto, DepartmentDto, DocumentListDto } from './admin-reference.service';
import { AdminReferenceService } from './admin-reference.service';
import { mapKbAdminError } from './kb-admin.error-mapper';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GROUP_TYPES = new Set(['dept', 'dept_subtree', 'group', 'user']);
const DOCUMENT_STATUSES = new Set([
  'pending',
  'parsing',
  'chunking',
  'embedding',
  'completed',
  'failed',
]);

@Controller('admin')
@UseGuards(EmployeeAuthGuard)
export class AdminReferenceController {
  constructor(private readonly reference: AdminReferenceService) {}

  @Get('departments')
  async departments(@Req() request: AuthenticatedRequest): Promise<DepartmentDto[]> {
    try {
      return await this.reference.departments(request.access!);
    } catch (error) {
      throw mapKbAdminError(error);
    }
  }

  @Get('acl-groups')
  async aclGroups(
    @Query('type') typeValue: string | string[] | undefined,
    @Query('q') queryValue: string | string[] | undefined,
    @Query('limit') limitValue: string | string[] | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<AclGroupDto[]> {
    const type = firstValue(typeValue);
    if (type !== undefined && !GROUP_TYPES.has(type)) {
      throw new BadRequestException(
        envelope('INVALID_QUERY', 'type is not a valid ACL group type'),
      );
    }
    const query = firstValue(queryValue);
    if (query !== undefined && query.length > 80) {
      throw new BadRequestException(envelope('INVALID_QUERY', 'q must be at most 80 characters'));
    }
    const limit = parseLimit(limitValue, 200, 500);
    try {
      return await this.reference.aclGroups(request.access!, { type, query, limit });
    } catch (error) {
      throw mapKbAdminError(error);
    }
  }

  @Get('kbs/:kbId/documents')
  async documents(
    @Param('kbId') kbId: string,
    @Query('status') statusValue: string | string[] | undefined,
    @Query('classification') classificationValue: string | string[] | undefined,
    @Query('cursor') cursorValue: string | string[] | undefined,
    @Query('limit') limitValue: string | string[] | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<DocumentListDto> {
    if (!UUID_PATTERN.test(kbId)) {
      throw new BadRequestException(envelope('INVALID_QUERY', 'kbId must be a UUID'));
    }
    const status = firstValue(statusValue);
    if (status !== undefined && !DOCUMENT_STATUSES.has(status)) {
      throw new BadRequestException(envelope('INVALID_QUERY', 'status is not valid'));
    }
    const classification = parseClassification(classificationValue);
    const cursor = firstValue(cursorValue);
    if (cursor !== undefined && !UUID_PATTERN.test(cursor)) {
      throw new BadRequestException(envelope('INVALID_QUERY', 'cursor must be a UUID'));
    }
    const limit = parseLimit(limitValue, 20, 100);

    try {
      return await this.reference.documents(request.access!, kbId, {
        status,
        classification,
        cursor,
        limit,
      });
    } catch (error) {
      throw mapKbAdminError(error);
    }
  }
}

function firstValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim() || undefined;
}

function parseLimit(
  value: string | string[] | undefined,
  defaultValue: number,
  max: number,
): number {
  const raw = firstValue(value);
  if (raw === undefined) {
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new BadRequestException(
      envelope('INVALID_QUERY', `limit must be an integer between 1 and ${max}`),
    );
  }
  return parsed;
}

function parseClassification(value: string | string[] | undefined): number | undefined {
  const raw = firstValue(value);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2) {
    throw new BadRequestException(envelope('INVALID_QUERY', 'classification must be 0, 1 or 2'));
  }
  return parsed;
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
