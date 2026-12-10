import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import type { AuditCursor, AuditResult } from '../audit/audit.types';
import { type AuthenticatedRequest, EmployeeAuthGuard } from '../auth/employee-auth.guard';
import { AdminAccessService } from './admin-access.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESULTS = new Set(['allowed', 'denied']);
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_TEXT_LENGTH = 100;

interface AuditLogDto {
  id: string;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  result: AuditResult;
  reason: string | null;
  ip: string | null;
  createdAt: string;
}

interface AuditLogPage {
  items: AuditLogDto[];
  nextCursor: string | null;
}

@Controller('admin/audit-logs')
@UseGuards(EmployeeAuthGuard)
export class AuditLogController {
  constructor(
    private readonly audit: AuditService,
    private readonly adminAccess: AdminAccessService,
  ) {}

  @Get()
  async list(
    @Query() query: Record<string, string | string[] | undefined>,
    @Req() request: AuthenticatedRequest,
  ): Promise<AuditLogPage> {
    if (!this.adminAccess.isPlatformAdmin(request.access!)) {
      await this.audit.record({
        actorId: request.access!.employeeId,
        action: 'audit.read',
        resourceType: 'audit_log',
        resourceId: null,
        result: 'denied',
        reason: 'FORBIDDEN',
      });
      throw new ForbiddenException(envelope('FORBIDDEN', 'platform admin is required'));
    }

    const filter = parseQuery(query);
    const result = await this.audit.list(filter);

    return {
      items: result.items.map((row) => ({
        id: row.id,
        actorId: row.actorId,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        result: row.result,
        reason: row.reason,
        ip: row.ip,
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
    };
  }
}

function parseQuery(query: Record<string, string | string[] | undefined>) {
  const actorId = optionalUuid(query.actorId, 'actorId');
  const resourceId = optionalUuid(query.resourceId, 'resourceId');
  const action = optionalText(query.action, 'action');
  const resourceType = optionalText(query.resourceType, 'resourceType');
  const result = optionalResult(query.result);
  const from = optionalDate(query.from, 'from');
  const to = optionalDate(query.to, 'to');
  if (from && to && from > to) {
    throw new BadRequestException(envelope('INVALID_QUERY', 'from must be before to'));
  }

  const limit = parseLimit(query.limit);
  const cursor = parseCursor(query.cursor);

  return { actorId, resourceId, action, resourceType, result, from, to, limit, cursor };
}

function optionalText(value: string | string[] | undefined, field: string): string | undefined {
  const text = firstValue(value);
  if (text === undefined) {
    return undefined;
  }
  if (text.length === 0 || text.length > MAX_TEXT_LENGTH) {
    throw new BadRequestException(
      envelope('INVALID_QUERY', `${field} must be 1..${MAX_TEXT_LENGTH} characters`),
    );
  }
  return text;
}

function optionalUuid(value: string | string[] | undefined, field: string): string | undefined {
  const text = firstValue(value);
  if (text === undefined) {
    return undefined;
  }
  if (!UUID_PATTERN.test(text)) {
    throw new BadRequestException(envelope('INVALID_QUERY', `${field} must be a UUID`));
  }
  return text;
}

function optionalResult(value: string | string[] | undefined): AuditResult | undefined {
  const text = firstValue(value);
  if (text === undefined) {
    return undefined;
  }
  if (!RESULTS.has(text)) {
    throw new BadRequestException(envelope('INVALID_QUERY', 'result must be allowed or denied'));
  }
  return text as AuditResult;
}

function optionalDate(value: string | string[] | undefined, field: string): Date | undefined {
  const text = firstValue(value);
  if (text === undefined) {
    return undefined;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(envelope('INVALID_QUERY', `${field} must be an ISO date`));
  }
  return parsed;
}

function parseLimit(value: string | string[] | undefined): number {
  const text = firstValue(value);
  if (text === undefined) {
    return DEFAULT_LIMIT;
  }
  const limit = Number(text);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new BadRequestException(
      envelope('INVALID_QUERY', `limit must be an integer between 1 and ${MAX_LIMIT}`),
    );
  }
  return limit;
}

function parseCursor(value: string | string[] | undefined): AuditCursor | undefined {
  const text = firstValue(value);
  if (text === undefined) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    throw new BadRequestException(envelope('INVALID_QUERY', 'cursor is malformed'));
  }
  const record = parsed as { createdAt?: unknown; id?: unknown };
  const createdAt =
    typeof record.createdAt === 'string' ? new Date(record.createdAt) : new Date(Number.NaN);
  if (
    Number.isNaN(createdAt.getTime()) ||
    typeof record.id !== 'string' ||
    !UUID_PATTERN.test(record.id)
  ) {
    throw new BadRequestException(envelope('INVALID_QUERY', 'cursor is malformed'));
  }
  return { createdAt, id: record.id };
}

function encodeCursor(cursor: AuditCursor): string {
  return Buffer.from(
    JSON.stringify({ createdAt: cursor.createdAt.toISOString(), id: cursor.id }),
  ).toString('base64url');
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
