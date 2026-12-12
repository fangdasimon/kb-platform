import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { AclModule } from '../src/modules/acl/acl.module';
import { AclService } from '../src/modules/acl/acl.service';
import { AdminModule } from '../src/modules/admin/admin.module';
import { AdminReferenceService } from '../src/modules/admin/admin-reference.service';
import { KbAdminService } from '../src/modules/admin/kb-admin.service';
import { AuditModule } from '../src/modules/audit/audit.module';

const SOURCE = 'admin-reference-test';
const ROOT = '00000000-0000-4000-8000-00000000e201';
const HR = '00000000-0000-4000-8000-00000000e202';
const HR_TEAM = '00000000-0000-4000-8000-00000000e203';
const RD = '00000000-0000-4000-8000-00000000e204';
const PLATFORM = '00000000-0000-4000-8000-00000000e211';
const HR_ADMIN = '00000000-0000-4000-8000-00000000e212';
const RD_ADMIN = '00000000-0000-4000-8000-00000000e213';
const HR_USER = '00000000-0000-4000-8000-00000000e214';
const PLATFORM_GROUP = '00000000-0000-4000-8000-00000000e221';
const KB_ADMIN_GROUP = '00000000-0000-4000-8000-00000000e222';
const MANUAL_GROUP = '00000000-0000-4000-8000-00000000e223';
const HR_SUBTREE = '00000000-0000-4000-8000-00000000e224';
const RD_SUBTREE = '00000000-0000-4000-8000-00000000e225';
const HR_TEAM_SUBTREE = '00000000-0000-4000-8000-00000000e226';
const HR_KB = '00000000-0000-4000-8000-00000000e231';
const RD_KB = '00000000-0000-4000-8000-00000000e232';
const DOC_1 = '00000000-0000-4000-8000-00000000e241';
const DOC_2 = '00000000-0000-4000-8000-00000000e242';
const DOC_3 = '00000000-0000-4000-8000-00000000e243';

describe('admin reference APIs', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let acl: AclService;
  let reference: AdminReferenceService;
  let kbAdmin: KbAdminService;
  let createdPlatformGroup = false;
  let createdKbAdminGroup = false;

  async function cleanup(): Promise<void> {
    const deptIds = [ROOT, HR, HR_TEAM, RD];
    await prisma.document.deleteMany({ where: { kbId: { in: [HR_KB, RD_KB] } } });
    await prisma.knowledgeBase.deleteMany({ where: { id: { in: [HR_KB, RD_KB] } } });
    await prisma.auditLog.deleteMany({
      where: { actorId: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER] } },
    });
    await prisma.aclGroupMember.deleteMany({
      where: { subjectId: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER] } },
    });
    const groups = [MANUAL_GROUP, HR_SUBTREE, RD_SUBTREE, HR_TEAM_SUBTREE];
    if (createdPlatformGroup) {
      groups.push(PLATFORM_GROUP);
    }
    if (createdKbAdminGroup) {
      groups.push(KB_ADMIN_GROUP);
    }
    await prisma.aclGroup.deleteMany({ where: { id: { in: groups } } });
    await prisma.employeeDepartment.deleteMany({
      where: { employeeId: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER] } },
    });
    await prisma.employee.deleteMany({
      where: { id: { in: [PLATFORM, HR_ADMIN, RD_ADMIN, HR_USER] } },
    });
    for (const id of [HR_TEAM, HR, RD]) {
      await prisma.department.updateMany({ where: { id }, data: { parentId: null } });
    }
    await prisma.department.deleteMany({ where: { id: { in: deptIds } } });
  }

  async function access(unionId: string) {
    const value = await acl.getUserAccessByUnionId(unionId);
    if (!value) {
      throw new Error(`missing employee ${unionId}`);
    }
    return value;
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, AclModule, AdminModule, AuditModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    acl = moduleRef.get(AclService);
    reference = moduleRef.get(AdminReferenceService);
    kbAdmin = moduleRef.get(KbAdminService);

    await cleanup();
    await prisma.department.createMany({
      data: [
        {
          id: ROOT,
          parentId: null,
          path: '/ref-root',
          name: 'Root',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR,
          parentId: ROOT,
          path: '/ref-root/hr',
          name: 'HR',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_TEAM,
          parentId: HR,
          path: '/ref-root/hr/team',
          name: 'HR Team',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD,
          parentId: ROOT,
          path: '/ref-root/rd',
          name: 'RD',
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employee.createMany({
      data: [
        { id: PLATFORM, unionId: 'ref-platform', name: 'Platform', employeeNo: 'REF-001' },
        { id: HR_ADMIN, unionId: 'ref-hr-admin', name: 'HR Admin', employeeNo: 'REF-002' },
        { id: RD_ADMIN, unionId: 'ref-rd-admin', name: 'RD Admin', employeeNo: 'REF-003' },
        { id: HR_USER, unionId: 'ref-hr-user', name: 'HR User', employeeNo: 'REF-004' },
      ].map((employee) => ({
        ...employee,
        status: 'active',
        email: null,
        title: null,
        source: SOURCE,
        syncedAt: new Date(),
      })),
    });
    await prisma.employeeDepartment.createMany({
      data: [
        { employeeId: HR_ADMIN, deptId: HR, isPrimary: true },
        { employeeId: RD_ADMIN, deptId: RD, isPrimary: true },
        { employeeId: HR_USER, deptId: HR, isPrimary: true },
      ],
    });

    const ensureGroup = async (name: string, fallbackId: string) => {
      const existing = await prisma.aclGroup.findFirst({
        where: { type: 'group', refId: null, name },
        select: { id: true },
      });
      if (existing) {
        return { id: existing.id, created: false };
      }
      await prisma.aclGroup.create({
        data: { id: fallbackId, type: 'group', refId: null, name, classification: 1 },
      });
      return { id: fallbackId, created: true };
    };
    const platformGroup = await ensureGroup('平台管理员', PLATFORM_GROUP);
    const kbAdminGroup = await ensureGroup('知识管理员', KB_ADMIN_GROUP);
    createdPlatformGroup = platformGroup.created;
    createdKbAdminGroup = kbAdminGroup.created;

    await prisma.aclGroup.createMany({
      data: [
        {
          id: HR_SUBTREE,
          type: 'dept_subtree',
          refId: HR,
          name: 'HR subtree',
          classification: 1,
        },
        {
          id: RD_SUBTREE,
          type: 'dept_subtree',
          refId: RD,
          name: 'RD subtree',
          classification: 1,
        },
        {
          id: HR_TEAM_SUBTREE,
          type: 'dept_subtree',
          refId: HR_TEAM,
          name: 'HR Team subtree',
          classification: 1,
        },
        {
          id: MANUAL_GROUP,
          type: 'group',
          refId: null,
          name: 'Reference Group',
          classification: 1,
        },
      ],
    });
    await prisma.aclGroupMember.createMany({
      data: [
        { groupId: platformGroup.id, subjectType: 'employee', subjectId: PLATFORM },
        { groupId: kbAdminGroup.id, subjectType: 'employee', subjectId: HR_ADMIN },
        { groupId: kbAdminGroup.id, subjectType: 'employee', subjectId: RD_ADMIN },
      ],
    });
    await prisma.knowledgeBase.createMany({
      data: [
        {
          id: HR_KB,
          name: 'HR KB',
          ownerDeptId: HR_TEAM,
          defaultPermission: 'read',
          classification: 1,
          createdBy: HR_ADMIN,
        },
        {
          id: RD_KB,
          name: 'RD KB',
          ownerDeptId: RD,
          defaultPermission: 'read',
          classification: 1,
          createdBy: RD_ADMIN,
        },
      ],
    });
    await prisma.document.createMany({
      data: [
        {
          id: DOC_1,
          kbId: HR_KB,
          title: 'HR completed',
          sourceUri: `${SOURCE}/${DOC_1}`,
          classification: 1,
          status: 'completed',
        },
        {
          id: DOC_2,
          kbId: HR_KB,
          title: 'HR failed',
          sourceUri: `${SOURCE}/${DOC_2}`,
          classification: 2,
          status: 'failed',
        },
        {
          id: DOC_3,
          kbId: HR_KB,
          title: 'HR pending',
          sourceUri: `${SOURCE}/${DOC_3}`,
          classification: 0,
          status: 'pending',
        },
      ],
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('scopes the department tree by admin role', async () => {
    const platform = await access('ref-platform');
    const hrAdmin = await access('ref-hr-admin');
    const rdAdmin = await access('ref-rd-admin');
    const hrUser = await access('ref-hr-user');

    const all = await reference.departments(platform);
    expect(all.map((department) => department.id)).toEqual(
      expect.arrayContaining([ROOT, HR, HR_TEAM, RD]),
    );

    const hr = await reference.departments(hrAdmin);
    expect(hr.map((department) => department.id)).toEqual([HR, HR_TEAM]);

    const rd = await reference.departments(rdAdmin);
    expect(rd.map((department) => department.id)).toEqual([RD]);

    await expect(reference.departments(hrUser)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const denied = await prisma.auditLog.findFirst({
      where: { actorId: HR_USER, action: 'admin.denied', resourceType: 'department' },
    });
    expect(denied).toMatchObject({ result: 'denied', reason: 'FORBIDDEN' });
  });

  it('lists ACL groups with type/query/limit and rejects invalid types', async () => {
    const hrAdmin = await access('ref-hr-admin');
    const groups = await reference.aclGroups(hrAdmin, { limit: 500 });
    expect(groups.map((group) => group.id)).toEqual(expect.arrayContaining([MANUAL_GROUP]));

    const filtered = await reference.aclGroups(hrAdmin, { query: 'Reference', limit: 10 });
    expect(filtered).toEqual([
      expect.objectContaining({ id: MANUAL_GROUP, name: 'Reference Group' }),
    ]);

    await expect(
      reference.aclGroups(hrAdmin, { type: 'invalid', limit: 10 }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    const hrUser = await access('ref-hr-user');
    await expect(reference.aclGroups(hrUser, { limit: 10 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const denied = await prisma.auditLog.findFirst({
      where: { actorId: HR_USER, action: 'admin.denied', resourceType: 'acl_group' },
    });
    expect(denied).toMatchObject({ result: 'denied', reason: 'FORBIDDEN' });
  });

  it('returns managed KBs for the admin scope only', async () => {
    const platform = await access('ref-platform');
    const hrAdmin = await access('ref-hr-admin');
    const rdAdmin = await access('ref-rd-admin');
    const hrUser = await access('ref-hr-user');

    const all = await kbAdmin.list(platform, undefined, 'managed');
    expect(all.map((kb) => kb.id)).toEqual(expect.arrayContaining([HR_KB, RD_KB]));

    const hr = await kbAdmin.list(hrAdmin, undefined, 'managed');
    expect(hr.map((kb) => kb.id)).toEqual([HR_KB]);

    const rd = await kbAdmin.list(rdAdmin, undefined, 'managed');
    expect(rd.map((kb) => kb.id)).toEqual([RD_KB]);

    await expect(kbAdmin.list(hrUser, undefined, 'managed')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(kbAdmin.list(hrAdmin, undefined, 'other')).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  it('lists KB documents with filters, pagination and admin scope', async () => {
    const hrAdmin = await access('ref-hr-admin');
    const rdAdmin = await access('ref-rd-admin');

    const first = await reference.documents(hrAdmin, HR_KB, { limit: 1 });
    expect(first.data).toHaveLength(1);
    expect(first.nextCursor).toBe(first.data[0]?.id);

    const second = await reference.documents(hrAdmin, HR_KB, {
      limit: 1,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.data).toHaveLength(1);
    expect(second.data[0]?.id).not.toBe(first.data[0]?.id);
    expect(second.nextCursor).not.toBeNull();

    const third = await reference.documents(hrAdmin, HR_KB, {
      limit: 1,
      cursor: second.nextCursor ?? undefined,
    });
    expect(third.data).toHaveLength(1);
    expect(third.nextCursor).toBeNull();

    const empty = await reference.documents(hrAdmin, HR_KB, { status: 'parsing', limit: 20 });
    expect(empty).toEqual({ data: [], nextCursor: null });

    const failed = await reference.documents(hrAdmin, HR_KB, { status: 'failed', limit: 20 });
    expect(failed.data.map((document) => document.id)).toEqual([DOC_2]);

    const confidential = await reference.documents(hrAdmin, HR_KB, {
      classification: 2,
      limit: 20,
    });
    expect(confidential.data.map((document) => document.id)).toEqual([DOC_2]);

    await expect(reference.documents(rdAdmin, HR_KB, { limit: 20 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const hrUser = await access('ref-hr-user');
    await expect(reference.documents(hrUser, HR_KB, { limit: 20 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      reference.documents(hrAdmin, '00000000-0000-4000-8000-00000000e299', { limit: 20 }),
    ).rejects.toMatchObject({ code: 'KB_NOT_FOUND' });
  });
});
