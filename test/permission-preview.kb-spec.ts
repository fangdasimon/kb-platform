import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { AclModule } from '../src/modules/acl/acl.module';
import { AclService } from '../src/modules/acl/acl.service';
import type { UserAccess } from '../src/modules/acl/acl.types';
import { AdminModule } from '../src/modules/admin/admin.module';
import { PermissionPreviewService } from '../src/modules/admin/permission-preview.service';

const SOURCE = 'preview-test';
const ROOT_DEPT = '00000000-0000-4000-8000-00000000ce10';
const HR_DEPT = '00000000-0000-4000-8000-00000000ce11';
const RD_DEPT = '00000000-0000-4000-8000-00000000ce12';
const PLATFORM = '00000000-0000-4000-8000-00000000ce21';
const HR_ADMIN = '00000000-0000-4000-8000-00000000ce22';
const ZHANG = '00000000-0000-4000-8000-00000000ce23';
const LI = '00000000-0000-4000-8000-00000000ce24';
const WANG = '00000000-0000-4000-8000-00000000ce25';
const LEAVER = '00000000-0000-4000-8000-00000000ce26';
const PLATFORM_GROUP_FALLBACK = '00000000-0000-4000-8000-00000000ce31';
const KB_ADMIN_GROUP_FALLBACK = '00000000-0000-4000-8000-00000000ce32';
const HR_GROUP = '00000000-0000-4000-8000-00000000ce33';
const HR_SUBTREE = '00000000-0000-4000-8000-00000000ce34';
const RD_SUBTREE = '00000000-0000-4000-8000-00000000ce35';
const HRBP_GROUP = '00000000-0000-4000-8000-00000000ce36';
const HR_KB = '00000000-0000-4000-8000-00000000ce41';
const RD_KB = '00000000-0000-4000-8000-00000000ce42';
const SALARY_DOC = '00000000-0000-4000-8000-00000000ce51';
const RD_DOC = '00000000-0000-4000-8000-00000000ce52';

describe('Permission preview', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let acl: AclService;
  let preview: PermissionPreviewService;
  let platform: UserAccess;
  let hrAdmin: UserAccess;
  let zhang: UserAccess;
  let platformGroupId: string;
  let kbAdminGroupId: string;
  let createdPlatformGroup = false;
  let createdKbAdminGroup = false;

  async function cleanup(): Promise<void> {
    await prisma.document
      .deleteMany({ where: { kbId: { in: [HR_KB, RD_KB] } } })
      .catch(() => undefined);
    await prisma.knowledgeBase
      .deleteMany({ where: { id: { in: [HR_KB, RD_KB] } } })
      .catch(() => undefined);
    await prisma.aclGroupMember
      .deleteMany({ where: { subjectId: { in: [PLATFORM, HR_ADMIN, ZHANG, LI, WANG, LEAVER] } } })
      .catch(() => undefined);
    const removableGroups = [HR_GROUP, HR_SUBTREE, RD_SUBTREE, HRBP_GROUP];
    if (createdPlatformGroup) {
      removableGroups.push(platformGroupId);
    }
    if (createdKbAdminGroup) {
      removableGroups.push(kbAdminGroupId);
    }
    await prisma.aclGroup
      .deleteMany({ where: { id: { in: removableGroups } } })
      .catch(() => undefined);
    await prisma.employeeDepartment
      .deleteMany({ where: { employeeId: { in: [PLATFORM, HR_ADMIN, ZHANG, LI, WANG, LEAVER] } } })
      .catch(() => undefined);
    await prisma.employee
      .deleteMany({ where: { id: { in: [PLATFORM, HR_ADMIN, ZHANG, LI, WANG, LEAVER] } } })
      .catch(() => undefined);
    for (const id of [HR_DEPT, RD_DEPT]) {
      await prisma.department
        .updateMany({ where: { id }, data: { parentId: null } })
        .catch(() => undefined);
    }
    await prisma.department
      .deleteMany({ where: { id: { in: [HR_DEPT, RD_DEPT] } } })
      .catch(() => undefined);
    await prisma.department.deleteMany({ where: { id: ROOT_DEPT } }).catch(() => undefined);
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, AclModule, AdminModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    acl = moduleRef.get(AclService);
    preview = moduleRef.get(PermissionPreviewService);

    await cleanup();

    await prisma.department.createMany({
      data: [
        {
          id: ROOT_DEPT,
          parentId: null,
          path: '/preview-root',
          name: 'Preview Root',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_DEPT,
          parentId: ROOT_DEPT,
          path: '/preview-root/hr',
          name: '人力资源部',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD_DEPT,
          parentId: ROOT_DEPT,
          path: '/preview-root/rd',
          name: '研发部',
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employee.createMany({
      data: [
        {
          id: PLATFORM,
          unionId: 'preview-platform',
          name: '平台管理员',
          status: 'active',
          employeeNo: 'PV-001',
          email: 'platform@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_ADMIN,
          unionId: 'preview-hr-admin',
          name: 'HR 管理员',
          status: 'active',
          employeeNo: 'PV-002',
          email: 'hr-admin@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: ZHANG,
          unionId: 'preview-zhang',
          name: '张三',
          status: 'active',
          employeeNo: 'PV-003',
          email: 'zhang@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: LI,
          unionId: 'preview-li',
          name: '李四',
          status: 'active',
          employeeNo: 'PV-004',
          email: 'li@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: WANG,
          unionId: 'preview-wang',
          name: '王五',
          status: 'active',
          employeeNo: 'PV-005',
          email: 'wang@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: LEAVER,
          unionId: 'preview-left',
          name: '离职员工',
          status: 'left',
          employeeNo: 'PV-006',
          email: 'left@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employeeDepartment.createMany({
      data: [
        { employeeId: PLATFORM, deptId: ROOT_DEPT, isPrimary: true },
        { employeeId: HR_ADMIN, deptId: HR_DEPT, isPrimary: true },
        { employeeId: ZHANG, deptId: HR_DEPT, isPrimary: true },
        { employeeId: LI, deptId: HR_DEPT, isPrimary: true },
        { employeeId: WANG, deptId: RD_DEPT, isPrimary: true },
      ],
    });
    await prisma.aclGroup.createMany({
      data: [
        { id: HR_GROUP, type: 'dept', refId: HR_DEPT, name: '人力资源部', classification: 1 },
        {
          id: HR_SUBTREE,
          type: 'dept_subtree',
          refId: HR_DEPT,
          name: '人力资源部（含子部门）',
          classification: 1,
        },
        {
          id: RD_SUBTREE,
          type: 'dept_subtree',
          refId: RD_DEPT,
          name: '研发部（含子部门）',
          classification: 1,
        },
        { id: HRBP_GROUP, type: 'group', refId: null, name: 'Preview HRBP 组', classification: 2 },
      ],
    });
    const ensureAdminGroup = async (
      name: string,
      fallbackId: string,
    ): Promise<{ id: string; created: boolean }> => {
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
    const platformGroup = await ensureAdminGroup('平台管理员', PLATFORM_GROUP_FALLBACK);
    const kbAdminGroup = await ensureAdminGroup('知识管理员', KB_ADMIN_GROUP_FALLBACK);
    platformGroupId = platformGroup.id;
    kbAdminGroupId = kbAdminGroup.id;
    createdPlatformGroup = platformGroup.created;
    createdKbAdminGroup = kbAdminGroup.created;
    await prisma.aclGroupMember.createMany({
      data: [
        { groupId: platformGroupId, subjectType: 'employee', subjectId: PLATFORM },
        { groupId: kbAdminGroupId, subjectType: 'employee', subjectId: HR_ADMIN },
        { groupId: HRBP_GROUP, subjectType: 'employee', subjectId: ZHANG },
      ],
    });
    await prisma.knowledgeBase.createMany({
      data: [
        {
          id: HR_KB,
          name: 'Preview HR KB',
          ownerDeptId: HR_DEPT,
          defaultPermission: 'read',
          classification: 2,
          createdBy: PLATFORM,
        },
        {
          id: RD_KB,
          name: 'Preview RD KB',
          ownerDeptId: RD_DEPT,
          defaultPermission: 'read',
          classification: 2,
          createdBy: PLATFORM,
        },
      ],
    });
    await prisma.document.createMany({
      data: [
        {
          id: SALARY_DOC,
          kbId: HR_KB,
          title: '薪酬带宽',
          sourceUri: 'preview/salary',
          classification: 2,
          aclGroupIds: [HR_GROUP],
          derivedFrom: [],
          status: 'completed',
        },
        {
          id: RD_DOC,
          kbId: RD_KB,
          title: '研发规范',
          sourceUri: 'preview/rd',
          classification: 1,
          aclGroupIds: [RD_SUBTREE],
          derivedFrom: [],
          status: 'completed',
        },
      ],
    });

    platform = (await acl.getUserAccessByUnionId('preview-platform'))!;
    hrAdmin = (await acl.getUserAccessByUnionId('preview-hr-admin'))!;
    zhang = (await acl.getUserAccessByUnionId('preview-zhang'))!;
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('explains allowed access exactly as the ACL decision', async () => {
    const result = await preview.preview(platform, 'preview-zhang', SALARY_DOC);

    expect(result.allowed).toBe(true);
    expect(result.actor).toMatchObject({ unionId: 'preview-zhang', found: true });
    expect(result.document).toMatchObject({ id: SALARY_DOC, title: '薪酬带宽' });
    expect(result.clearance).toBe(2);
    expect(result.reasons).toEqual([]);

    const decision = acl.canReadDocument(
      zhang,
      await acl.findDocument(SALARY_DOC).then((document) => document!),
    );
    expect(result.allowed).toBe(decision.allowed);
    expect(result.reasons).toEqual(decision.reasons);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          actorId: PLATFORM,
          action: 'permission.preview',
          resourceId: SALARY_DOC,
          result: 'allowed',
        },
      }),
    ).not.toBeNull();
  });

  it('explains a classification denial for an HR employee', async () => {
    const result = await preview.preview(platform, 'preview-li', SALARY_DOC);

    expect(result.allowed).toBe(false);
    expect(result.reasons.map((reason) => reason.code)).toEqual(['CLASSIFICATION_TOO_LOW']);
    expect(result.clearance).toBe(1);
  });

  it('explains a group mismatch for another department', async () => {
    const result = await preview.preview(platform, 'preview-wang', SALARY_DOC);

    expect(result.allowed).toBe(false);
    expect(result.reasons.map((reason) => reason.code)).toEqual([
      'ACL_GROUP_MISMATCH',
      'CLASSIFICATION_TOO_LOW',
    ]);
  });

  it('explains inactive and unknown employees', async () => {
    const leaver = await preview.preview(platform, 'preview-left', SALARY_DOC);
    expect(leaver.allowed).toBe(false);
    expect(leaver.reasons.map((reason) => reason.code)).toEqual(['EMPLOYEE_INACTIVE']);

    const unknown = await preview.preview(platform, 'missing-union', SALARY_DOC);
    expect(unknown.allowed).toBe(false);
    expect(unknown.actor).toEqual({ unionId: 'missing-union', found: false });
    expect(unknown.reasons.map((reason) => reason.code)).toEqual(['EMPLOYEE_NOT_FOUND']);
  });

  it('restricts preview to admins of the document KB', async () => {
    await expect(preview.preview(hrAdmin, 'preview-li', RD_DOC)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    await expect(preview.preview(zhang, 'preview-zhang', SALARY_DOC)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const allowed = await preview.preview(platform, 'preview-wang', RD_DOC);
    expect(allowed.allowed).toBe(true);
  });

  it('returns not found for an unknown document', async () => {
    await expect(
      preview.preview(platform, 'preview-zhang', '00000000-0000-4000-8000-00000000ceff'),
    ).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
  });
});
