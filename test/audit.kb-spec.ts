import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { AuditModule } from '../src/modules/audit/audit.module';
import { AuditService } from '../src/modules/audit/audit.service';

describe('Audit log storage and queries', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let audit: AuditService;
  const actorA = randomUUID();
  const actorB = randomUUID();
  const documentId = randomUUID();
  const kbId = randomUUID();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, AuditModule],
    }).compile();
    prisma = moduleRef.get(PrismaService);
    audit = moduleRef.get(AuditService);

    await audit.record({
      actorId: actorA,
      action: 'qa.answer',
      resourceType: 'document',
      resourceId: documentId,
      result: 'denied',
      reason: 'ACL_DENIED',
      ip: '127.0.0.1',
    });
    await audit.record({
      actorId: actorA,
      action: 'document.upload',
      resourceType: 'knowledge_base',
      resourceId: kbId,
      result: 'allowed',
    });
    await audit.record({
      actorId: actorB,
      action: 'auth.login',
      resourceType: 'employee',
      resourceId: actorB,
      result: 'allowed',
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.auditLog
        .deleteMany({ where: { actorId: { in: [actorA, actorB] } } })
        .catch(() => undefined);
    }
    await moduleRef?.close();
  });

  it('filters by actor, action, resource and result', async () => {
    const byActor = await audit.list({ actorId: actorA, limit: 10 });
    expect(byActor.items).toHaveLength(2);
    expect(byActor.items.every((row) => row.actorId === actorA)).toBe(true);

    const byAction = await audit.list({ actorId: actorA, action: 'document.upload', limit: 10 });
    expect(byAction.items).toHaveLength(1);
    expect(byAction.items[0]?.result).toBe('allowed');

    const byResource = await audit.list({ resourceId: documentId, limit: 10 });
    expect(byResource.items).toHaveLength(1);
    expect(byResource.items[0]?.reason).toBe('ACL_DENIED');

    const denied = await audit.list({ actorId: actorA, result: 'denied', limit: 10 });
    expect(denied.items.map((row) => row.action)).toEqual(['qa.answer']);
  });

  it('paginates with a stable cursor without duplicates', async () => {
    const first = await audit.list({ actorId: actorA, limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).not.toBeNull();

    const second = await audit.list({
      actorId: actorA,
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    expect(second.nextCursor).toBeNull();
  });

  it('returns an empty page for an unknown actor', async () => {
    const empty = await audit.list({ actorId: randomUUID(), limit: 10 });
    expect(empty.items).toEqual([]);
    expect(empty.nextCursor).toBeNull();
  });
});
