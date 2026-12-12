import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { type AuthenticatedRequest, EmployeeAuthGuard } from '../auth/employee-auth.guard';
import { mapKbAdminError } from './kb-admin.error-mapper';
import {
  type CreateKnowledgeBaseDto,
  KbAdminService,
  type KnowledgeBaseDto,
  type UpdateKnowledgeBaseDto,
} from './kb-admin.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERMISSIONS = new Set(['read', 'write', 'manage']);

@Controller('admin/kbs')
@UseGuards(EmployeeAuthGuard)
export class KbAdminController {
  constructor(private readonly kbAdmin: KbAdminService) {}

  @Post()
  async create(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<KnowledgeBaseDto> {
    try {
      return await this.kbAdmin.create(request.access!, parseCreateBody(body));
    } catch (error) {
      throw mapKbAdminError(error);
    }
  }

  @Patch(':id')
  async update(
    @Param('id') knowledgeBaseId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<KnowledgeBaseDto> {
    try {
      return await this.kbAdmin.update(
        request.access!,
        assertUuid(knowledgeBaseId, 'id'),
        parseUpdateBody(body),
      );
    } catch (error) {
      throw mapKbAdminError(error);
    }
  }

  @Get(':id')
  async get(
    @Param('id') knowledgeBaseId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<KnowledgeBaseDto> {
    try {
      return await this.kbAdmin.get(request.access!, assertUuid(knowledgeBaseId, 'id'));
    } catch (error) {
      throw mapKbAdminError(error);
    }
  }

  @Get()
  async list(
    @Query('ownerDeptId') ownerDeptId: string | undefined,
    @Query('scope') scope: string | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<KnowledgeBaseDto[]> {
    const deptId = ownerDeptId === undefined ? undefined : assertUuid(ownerDeptId, 'ownerDeptId');
    try {
      return await this.kbAdmin.list(request.access!, deptId, scope);
    } catch (error) {
      throw mapKbAdminError(error);
    }
  }
}

function parseCreateBody(body: unknown): CreateKnowledgeBaseDto {
  const record = asRecord(body);
  return {
    name: requireString(record, 'name'),
    ownerDeptId: assertUuid(requireString(record, 'ownerDeptId'), 'ownerDeptId'),
    defaultPermission: requirePermission(record),
    classification: requireClassification(record),
    aclGroupIds: optionalUuidArray(record, 'aclGroupIds'),
  };
}

function parseUpdateBody(body: unknown): UpdateKnowledgeBaseDto {
  const record = asRecord(body);
  const result: UpdateKnowledgeBaseDto = {};
  if (record.name !== undefined) {
    result.name = requireString(record, 'name');
  }
  if (record.ownerDeptId !== undefined) {
    result.ownerDeptId = assertUuid(requireString(record, 'ownerDeptId'), 'ownerDeptId');
  }
  if (record.defaultPermission !== undefined) {
    result.defaultPermission = requirePermission(record);
  }
  if (record.classification !== undefined) {
    result.classification = requireClassification(record);
  }
  if (record.aclGroupIds !== undefined) {
    result.aclGroupIds = optionalUuidArray(record, 'aclGroupIds');
  }
  if (Object.keys(result).length === 0) {
    throw new BadRequestException(envelope('INVALID_BODY', 'at least one field is required'));
  }
  return result;
}

function asRecord(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(envelope('INVALID_BODY', 'request body must be an object'));
  }
  return body as Record<string, unknown>;
}

function requireString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(envelope('INVALID_BODY', `${field} must be a non-empty string`));
  }
  return value.trim();
}

function requirePermission(record: Record<string, unknown>): string {
  const value = requireString(record, 'defaultPermission');
  if (!PERMISSIONS.has(value)) {
    throw new BadRequestException(
      envelope('INVALID_BODY', 'defaultPermission must be read, write or manage'),
    );
  }
  return value;
}

function requireClassification(record: Record<string, unknown>): number {
  const value = record.classification;
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 2) {
    throw new BadRequestException(envelope('INVALID_BODY', 'classification must be 0, 1 or 2'));
  }
  return value as number;
}

function optionalUuidArray(record: Record<string, unknown>, field: string): string[] {
  const value = record[field];
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new BadRequestException(envelope('INVALID_BODY', `${field} must be an array of UUIDs`));
  }
  return value.map((entry) => assertUuid(entry, field));
}

function assertUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new BadRequestException(envelope('INVALID_BODY', `${field} must be a UUID`));
  }
  return value;
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
