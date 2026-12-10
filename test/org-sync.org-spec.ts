import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { HR_PROVIDER } from '../src/modules/org/hr-provider.port';
import { MockHrProvider } from '../src/modules/org/mock/mock-hr.provider';
import { OrgModule } from '../src/modules/org/org.module';
import { OrgSyncService } from '../src/modules/org/org-sync.service';

const SOURCE = 't033-test';

const FIXTURE = {
  source: SOURCE,
  revision: 1,
  capturedAt: '2026-12-10T08:00:00.000Z',
  departments: [
    { code: 't033-root', parentCode: null, name: 'T033 Root', classification: 1 },
    { code: 't033-mid', parentCode: 't033-root', name: 'T033 Mid', classification: 1 },
    { code: 't033-leaf', parentCode: 't033-mid', name: 'T033 Leaf', classification: 1 },
  ],
  employees: [
    {
      unionId: 't033-001',
      employeeNo: 'T033-001',
      name: 'T033 One',
      email: 't033-001@example.com',
      title: 'Engineer',
      status: 'active',
      departments: [{ code: 't033-leaf', isPrimary: true }],
    },
    {
      unionId: 't033-002',
      employeeNo: 'T033-002',
      name: 'T033 Two',
      email: 't033-002@example.com',
      title: 'Manager',
      status: 'active',
      departments: [{ code: 't033-mid', isPrimary: true }],
    },
    {
      unionId: 't033-left',
      employeeNo: 'T033-LEFT',
      name: 'T033 Leaver',
      email: 't033-left@example.com',
      title: 'Former',
      status: 'left',
      departments: [{ code: 't033-leaf', isPrimary: true }],
    },
  ],
  groups: [
    {
      name: 'T033 项目组',
      classification: 2,
      employeeUnionIds: ['t033-001'],
      departmentCodes: ['t033-mid'],
    },
  ],
  changes: [],
};

describe('Organisation full sync', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let sync: OrgSyncService;
  let fixtureDir: string;
  let employeeId: string;
  let midDepartmentId: string;

  async function cleanup(): Promise<void> {
    await prisma.$executeRaw`
      DELETE FROM acl_group_members gm
      USING acl_groups g
      WHERE gm.group_id = g.id
        AND (
          g.name LIKE 'T033 %'
          OR g.ref_id IN (SELECT id FROM employees WHERE source = ${SOURCE})
          OR g.ref_id IN (SELECT id FROM departments WHERE source = ${SOURCE})
        )
    `;
    await prisma.$executeRaw`
      DELETE FROM acl_groups g
      WHERE g.name LIKE 'T033 %'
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

  beforeAll(async () => {
    fixtureDir = await mkdtemp(join(tmpdir(), 'kb-org-sync-'));
    const fixturePath = join(fixtureDir, 'org.json');
    await writeFile(fixturePath, JSON.stringify(FIXTURE));

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, OrgModule],
    })
      .overrideProvider(HR_PROVIDER)
      .useValue(new MockHrProvider(fixturePath))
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

  it('writes the org tables and the ACL group table exactly as the fixture describes', async () => {
    const report = await sync.fullSync();
    expect(report).toMatchObject({
      source: SOURCE,
      departments: 3,
      employees: 3,
      active: 2,
      left: 1,
      groups: 10,
    });

    const departments = await prisma.department.findMany({
      where: { source: SOURCE },
      orderBy: { path: 'asc' },
    });
    expect(departments.map((department) => department.path)).toEqual([
      '/t033-root',
      '/t033-root/t033-mid',
      '/t033-root/t033-mid/t033-leaf',
    ]);
    const byPath = new Map(departments.map((department) => [department.path, department]));
    expect(byPath.get('/t033-root/t033-mid')?.parentId).toBe(byPath.get('/t033-root')?.id);
    expect(byPath.get('/t033-root/t033-mid/t033-leaf')?.parentId).toBe(
      byPath.get('/t033-root/t033-mid')?.id,
    );
    midDepartmentId = byPath.get('/t033-root/t033-mid')?.id ?? '';

    const employees = await prisma.employee.findMany({ where: { source: SOURCE } });
    expect(employees).toHaveLength(3);
    const active = employees.filter((employee) => employee.status === 'active');
    expect(active).toHaveLength(2);
    const leaver = employees.find((employee) => employee.unionId === 't033-left');
    expect(leaver?.status).toBe('left');
    employeeId = employees.find((employee) => employee.unionId === 't033-001')?.id ?? '';

    const leaverDepartments = await prisma.employeeDepartment.count({
      where: { employeeId: leaver?.id },
    });
    expect(leaverDepartments).toBe(0);

    const groups = await prisma.aclGroup.findMany({
      where: {
        OR: [
          { refId: { in: departments.map((department) => department.id) } },
          { refId: { in: employees.map((employee) => employee.id) } },
          { name: 'T033 项目组' },
        ],
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
    expect(groups).toHaveLength(10);
    expect(groups.filter((group) => group.type === 'dept')).toHaveLength(3);
    expect(groups.filter((group) => group.type === 'dept_subtree')).toHaveLength(3);
    expect(groups.filter((group) => group.type === 'user')).toHaveLength(3);
    expect(groups.filter((group) => group.type === 'group')).toHaveLength(1);

    const projectGroup = groups.find((group) => group.name === 'T033 项目组');
    expect(projectGroup?.classification).toBe(2);
    const subtreeGroup = groups.find(
      (group) => group.type === 'dept_subtree' && group.refId === midDepartmentId,
    );
    expect(subtreeGroup?.name).toBe('T033 Mid（含子部门）');
    expect(subtreeGroup?.classification).toBe(1);

    const members = await prisma.aclGroupMember.findMany({
      where: { groupId: projectGroup?.id },
    });
    expect(members).toHaveLength(2);
    expect(members).toEqual(
      expect.arrayContaining([
        { groupId: projectGroup?.id, subjectType: 'employee', subjectId: employeeId },
        { groupId: projectGroup?.id, subjectType: 'dept', subjectId: midDepartmentId },
      ]),
    );
  });

  it('is idempotent when the same snapshot is applied twice', async () => {
    const before = await prisma.aclGroup.count({
      where: { name: { in: ['T033 项目组', 'T033 Mid（含子部门）'] } },
    });
    const second = await sync.fullSync();

    expect(second.groups).toBe(10);
    const after = await prisma.aclGroup.count({
      where: { name: { in: ['T033 项目组', 'T033 Mid（含子部门）'] } },
    });
    expect(after).toBe(before);
    expect(await prisma.employee.count({ where: { source: SOURCE } })).toBe(3);
  });

  it('refuses an empty snapshot instead of marking everyone as left', async () => {
    const activeBefore = await prisma.employee.count({
      where: { source: SOURCE, status: 'active' },
    });
    const emptyModule = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, OrgModule],
    })
      .overrideProvider(HR_PROVIDER)
      .useValue({
        fetchSnapshot: () =>
          Promise.resolve({
            source: SOURCE,
            revision: 2,
            capturedAt: '2026-12-10T09:00:00.000Z',
            departments: [],
            employees: [],
            groups: [],
            changes: [],
          }),
        fetchChanges: () =>
          Promise.resolve({
            revision: 2,
            capturedAt: '2026-12-10T09:00:00.000Z',
            departments: [],
            employees: [],
            groups: [],
            removedEmployeeUnionIds: [],
          }),
      })
      .compile();

    try {
      const emptySync = emptyModule.get(OrgSyncService);
      await expect(emptySync.fullSync()).rejects.toThrow(/empty/i);
      expect(await prisma.employee.count({ where: { source: SOURCE, status: 'active' } })).toBe(
        activeBefore,
      );
    } finally {
      await emptyModule.close();
    }
  });
});
