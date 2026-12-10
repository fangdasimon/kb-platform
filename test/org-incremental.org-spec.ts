import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { HR_PROVIDER, type HrSnapshot } from '../src/modules/org/hr-provider.port';
import { MockHrProvider } from '../src/modules/org/mock/mock-hr.provider';
import { OrgModule } from '../src/modules/org/org.module';
import { OrgSyncService } from '../src/modules/org/org-sync.service';
import {
  ORG_SYNC_CURSOR,
  type OrgSyncCursor,
  type OrgSyncCursorStore,
} from '../src/modules/org/org-sync-cursor.port';

const SOURCE = 't034-test';

class MemoryCursorStore implements OrgSyncCursorStore {
  cursor: OrgSyncCursor | null = null;

  get(): Promise<OrgSyncCursor | null> {
    return Promise.resolve(this.cursor);
  }

  set(cursor: OrgSyncCursor): Promise<void> {
    this.cursor = cursor;
    return Promise.resolve();
  }
}

function baseFixture(): HrSnapshot {
  return {
    source: SOURCE,
    revision: 1,
    capturedAt: '2026-12-10T08:00:00.000Z',
    departments: [
      { code: 't034-root', parentCode: null, name: 'T034 Root', classification: 1 },
      { code: 't034-a', parentCode: 't034-root', name: 'T034 A', classification: 1 },
      { code: 't034-b', parentCode: 't034-root', name: 'T034 B', classification: 1 },
    ],
    employees: [
      {
        unionId: 't034-001',
        employeeNo: 'T034-001',
        name: 'T034 One',
        email: 't034-001@example.com',
        title: 'Engineer',
        status: 'active',
        departments: [{ code: 't034-a', isPrimary: true }],
      },
      {
        unionId: 't034-002',
        employeeNo: 'T034-002',
        name: 'T034 Two',
        email: 't034-002@example.com',
        title: 'Manager',
        status: 'active',
        departments: [{ code: 't034-b', isPrimary: true }],
      },
      {
        unionId: 't034-003',
        employeeNo: 'T034-003',
        name: 'T034 Three',
        email: 't034-003@example.com',
        title: 'Engineer',
        status: 'active',
        departments: [{ code: 't034-a', isPrimary: true }],
      },
    ],
    groups: [
      {
        name: 'T034 项目组',
        classification: 1,
        employeeUnionIds: ['t034-001', 't034-003'],
        departmentCodes: [],
      },
    ],
    changes: [],
  };
}

describe('Organisation incremental sync and reconciliation', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let sync: OrgSyncService;
  let cursor: MemoryCursorStore;
  let fixtureDir: string;
  let fixturePath: string;

  async function writeFixture(fixture: unknown): Promise<void> {
    await writeFile(fixturePath, JSON.stringify(fixture));
  }

  async function cleanup(): Promise<void> {
    await prisma.$executeRaw`
      DELETE FROM acl_group_members gm
      USING acl_groups g
      WHERE gm.group_id = g.id
        AND (
          g.name LIKE 'T034 %'
          OR g.ref_id IN (SELECT id FROM employees WHERE source = ${SOURCE})
          OR g.ref_id IN (SELECT id FROM departments WHERE source = ${SOURCE})
        )
    `;
    await prisma.$executeRaw`
      DELETE FROM acl_groups g
      WHERE g.name LIKE 'T034 %'
        OR g.ref_id IN (SELECT id FROM employees WHERE source = ${SOURCE})
        OR g.ref_id IN (SELECT id FROM departments WHERE source = ${SOURCE})
    `;
    await prisma.$executeRaw`
      DELETE FROM employee_departments ed
      USING employees e
      WHERE ed.employee_id = e.id AND e.source = ${SOURCE}
    `;
    await prisma.$executeRaw`DELETE FROM employees WHERE source = ${SOURCE}`;
    for (let pass = 0; pass < 5; pass += 1) {
      const deleted = await prisma.$executeRaw`
        DELETE FROM departments d
        WHERE d.source = ${SOURCE}
          AND NOT EXISTS (SELECT 1 FROM departments child WHERE child.parent_id = d.id)
      `;
      if (deleted === 0) {
        break;
      }
    }
  }

  async function departmentIdFor(unionId: string): Promise<string | null> {
    const employee = await prisma.employee.findFirst({
      where: { unionId, source: SOURCE },
      select: { id: true },
    });
    if (!employee) {
      return null;
    }
    const membership = await prisma.employeeDepartment.findFirst({
      where: { employeeId: employee.id },
      select: { deptId: true },
    });
    return membership?.deptId ?? null;
  }

  beforeAll(async () => {
    fixtureDir = await mkdtemp(join(tmpdir(), 'kb-org-incremental-'));
    fixturePath = join(fixtureDir, 'org.json');
    await writeFixture(baseFixture());

    cursor = new MemoryCursorStore();
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, OrgModule],
    })
      .overrideProvider(HR_PROVIDER)
      .useValue(new MockHrProvider(fixturePath))
      .overrideProvider(ORG_SYNC_CURSOR)
      .useValue(cursor)
      .compile();

    prisma = moduleRef.get(PrismaService);
    sync = moduleRef.get(OrgSyncService);
    await cleanup();
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
    if (fixtureDir) {
      await rm(fixtureDir, { recursive: true, force: true });
    }
  });

  it('applies a job change within one incremental sync', async () => {
    await sync.fullSync();
    const deptB = await prisma.department.findFirst({
      where: { path: '/t034-root/t034-b' },
      select: { id: true },
    });
    expect(deptB).toBeTruthy();
    expect(await departmentIdFor('t034-001')).not.toBe(deptB?.id);

    const next = baseFixture();
    next.revision = 2;
    next.capturedAt = '2026-12-10T09:00:00.000Z';
    const employee = next.employees.find((item) => item.unionId === 't034-001');
    if (!employee) {
      throw new Error('fixture employee missing');
    }
    employee.departments = [{ code: 't034-b', isPrimary: true }];
    next.changes.push({
      revision: 2,
      capturedAt: '2026-12-10T09:00:00.000Z',
      departments: [],
      employees: [employee],
      groups: [],
      removedEmployeeUnionIds: [],
    });
    await writeFixture(next);

    const report = await sync.incrementalSync();
    expect(report.mode).toBe('incremental');
    expect(report.revision).toBe(2);
    expect(await departmentIdFor('t034-001')).toBe(deptB?.id);
    expect(cursor.cursor).toEqual({ source: SOURCE, revision: 2 });
  });

  it('revokes a removed employee’s departments and manual-group rows', async () => {
    const next = baseFixture();
    next.revision = 3;
    next.capturedAt = '2026-12-10T10:00:00.000Z';
    next.employees = next.employees.filter((item) => item.unionId !== 't034-003');
    next.groups[0]?.employeeUnionIds.splice(1);
    next.changes = [
      {
        revision: 2,
        capturedAt: '2026-12-10T09:00:00.000Z',
        departments: [],
        employees: [],
        groups: [],
        removedEmployeeUnionIds: [],
      },
      {
        revision: 3,
        capturedAt: '2026-12-10T10:00:00.000Z',
        departments: [],
        employees: [],
        groups: [],
        removedEmployeeUnionIds: ['t034-003'],
      },
    ];
    await writeFixture(next);

    const report = await sync.incrementalSync();
    expect(report.mode).toBe('incremental');
    const employee = await prisma.employee.findFirst({
      where: { unionId: 't034-003', source: SOURCE },
      select: { id: true, status: true },
    });
    expect(employee?.status).toBe('left');
    expect(await prisma.employeeDepartment.count({ where: { employeeId: employee?.id } })).toBe(0);
    expect(
      await prisma.aclGroupMember.count({
        where: { subjectType: 'employee', subjectId: employee?.id },
      }),
    ).toBe(0);
  });

  it('escalates to a full sync when a manual group changes', async () => {
    const next = baseFixture();
    next.revision = 4;
    next.capturedAt = '2026-12-10T11:00:00.000Z';
    next.employees = next.employees.filter((item) => item.unionId !== 't034-003');
    const group = next.groups[0];
    if (!group) {
      throw new Error('fixture group missing');
    }
    group.employeeUnionIds = group.employeeUnionIds.filter((unionId) => unionId !== 't034-003');
    group.classification = 2;
    next.changes = [
      {
        revision: 4,
        capturedAt: '2026-12-10T11:00:00.000Z',
        departments: [],
        employees: [],
        groups: [group],
        removedEmployeeUnionIds: [],
      },
    ];
    await writeFixture(next);

    const report = await sync.incrementalSync();
    expect(report.mode).toBe('full');
    const stored = await prisma.aclGroup.findFirst({
      where: { type: 'group', name: 'T034 项目组' },
      select: { classification: true },
    });
    expect(stored?.classification).toBe(2);
  });

  it('is a no-op when the cursor is already at the fixture revision', async () => {
    const report = await sync.incrementalSync();
    expect(report.mode).toBe('incremental');
    expect(report.employees).toBe(0);
    expect(report.revision).toBe(4);
  });

  it('detects and repairs a missing ACL group during reconciliation', async () => {
    const department = await prisma.department.findFirst({
      where: { path: '/t034-root/t034-a' },
      select: { id: true },
    });
    await prisma.aclGroup.deleteMany({
      where: { type: 'dept_subtree', refId: department?.id },
    });

    const report = await sync.reconcile();
    expect(report.drifted).toBe(true);
    expect(report.drifts.length).toBeGreaterThan(0);
    expect(report.repaired).toBe(true);
    expect(
      await prisma.aclGroup.count({
        where: { type: 'dept_subtree', refId: department?.id },
      }),
    ).toBe(1);

    const clean = await sync.reconcile();
    expect(clean.drifted).toBe(false);
    expect(clean.drifts).toEqual([]);
    expect(clean.repaired).toBe(false);
  });

  it('retains departments removed from HR without reporting perpetual drift', async () => {
    await prisma.department.create({
      data: {
        path: '/t034-root/t034-historical',
        name: 'T034 Historical',
        source: SOURCE,
        syncedAt: new Date(),
      },
    });

    const report = await sync.reconcile();
    expect(report.drifted).toBe(false);
    expect(
      await prisma.department.count({
        where: { source: SOURCE, path: '/t034-root/t034-historical' },
      }),
    ).toBe(1);
  });
});
