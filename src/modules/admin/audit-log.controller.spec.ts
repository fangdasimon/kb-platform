import { randomUUID } from 'node:crypto';

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { UserAccess } from '../acl/acl.types';
import type { AuditService } from '../audit/audit.service';
import type { AdminAccessService } from './admin-access.service';
import { AuditLogController } from './audit-log.controller';

const ACCESS: UserAccess = {
  employeeId: randomUUID(),
  unionId: 'admin-union',
  name: 'Admin',
  status: 'active',
  departments: [],
  directDepartments: [],
  groups: [],
  clearance: 0,
};

function createController(items: unknown[] = [], nextCursor = null) {
  const list = vi.fn().mockResolvedValue({ items, nextCursor });
  const record = vi.fn().mockResolvedValue(undefined);
  const isPlatformAdmin = vi.fn().mockReturnValue(true);
  return {
    controller: new AuditLogController(
      { list, record } as unknown as AuditService,
      { isPlatformAdmin } as unknown as AdminAccessService,
    ),
    list,
    record,
    isPlatformAdmin,
  };
}

describe('AuditLogController', () => {
  it('maps filters and returns ISO timestamps', async () => {
    const actorId = randomUUID();
    const resourceId = randomUUID();
    const { controller, list } = createController([
      {
        id: randomUUID(),
        actorId,
        action: 'qa.answer',
        resourceType: 'document',
        resourceId,
        result: 'denied',
        reason: 'ACL_DENIED',
        ip: null,
        createdAt: new Date('2026-12-10T10:00:00.000Z'),
      },
    ]);

    const page = await controller.list({ actorId, result: 'denied', limit: '10' }, {
      access: ACCESS,
    } as never);

    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ actorId, result: 'denied', limit: 10 }),
    );
    expect(page.items[0]?.createdAt).toBe('2026-12-10T10:00:00.000Z');
    expect(page.nextCursor).toBeNull();
  });

  it('requires a platform admin and audits the denial', async () => {
    const { controller, isPlatformAdmin, record } = createController();
    isPlatformAdmin.mockReturnValue(false);

    await expect(controller.list({}, { access: ACCESS } as never)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ACCESS.employeeId,
        action: 'audit.read',
        result: 'denied',
        reason: 'FORBIDDEN',
      }),
    );
  });

  it('rejects malformed filters', async () => {
    const { controller } = createController();

    await expect(
      controller.list({ actorId: 'not-a-uuid' }, { access: ACCESS } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.list({ result: 'maybe' }, { access: ACCESS } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.list({ limit: '0' }, { access: ACCESS } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.list({ cursor: 'bm90LWpzb24=' }, { access: ACCESS } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
