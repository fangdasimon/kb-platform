import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import type { ObjectStorage } from '../src/infrastructure/storage/object-storage.port';
import { AclModule } from '../src/modules/acl/acl.module';
import { AclService } from '../src/modules/acl/acl.service';
import type { UserAccess } from '../src/modules/acl/acl.types';
import { AdminModule } from '../src/modules/admin/admin.module';
import { AdminAccessService } from '../src/modules/admin/admin-access.service';
import { KbAdminService } from '../src/modules/admin/kb-admin.service';
import { AuditModule } from '../src/modules/audit/audit.module';
import { AuditService } from '../src/modules/audit/audit.service';
import { DocumentUploadService } from '../src/modules/ingest/document-upload.service';
import { PrismaIngestRepository } from '../src/modules/ingest/prisma-ingest.repository';

const SOURCE = 'kb-policy-test';
const ROOT_DEPT = '00000000-0000-4000-8000-00000000bd10';
const HR_DEPT = '00000000-0000-4000-8000-00000000bd11';
const RD_DEPT = '00000000-0000-4000-8000-00000000bd12';
const PLATFORM = '00000000-0000-4000-8000-00000000bd21';
const HR_ADMIN = '00000000-0000-4000-8000-00000000bd22';
const HR_USER = '00000000-0000-4000-8000-00000000bd23';
const RD_USER = '00000000-0000-4000-8000-00000000bd24';
const PLATFORM_GROUP_FALLBACK = '00000000-0000-4000-8000-00000000bd31';
const KB_ADMIN_GROUP_FALLBACK = '00000000-0000-4000-8000-00000000bd32';
const HR_SUBTREE = '00000000-0000-4000-8000-00000000bd33';
const RD_SUBTREE = '00000000-0000-4000-8000-00000000bd34';
const EXTRA_GROUP = '00000000-0000-4000-8000-00000000bd35';
const ROOT_SUBTREE = '00000000-0000-4000-8000-00000000bd36';
const NOACL_DEPT = '00000000-0000-4000-8000-00000000bd13';
const BROKEN_KB = '00000000-0000-4000-8000-00000000bd41';

describe('KB ACL management and publish classification', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let acl: AclService;
  let adminAccess: AdminAccessService;
  let kbAdmin: KbAdminService;
  let upload: DocumentUploadService;
  let hrKbId: string;
  let rdKbId: string;
  let rootKbId: string;
  let uploadObject: ReturnType<typeof vi.fn>;
  let platform: UserAccess;
  let hrAdmin: UserAccess;
  let hrUser: UserAccess;
  let rdUser: UserAccess;
  let platformGroupId: string;
  let kbAdminGroupId: string;
  let createdPlatformGroup = false;
  let createdKbAdminGroup = false;

  async function cleanup(): Promise<void> {
    const testDepts = [ROOT_DEPT, HR_DEPT, RD_DEPT, NOACL_DEPT];
    await prisma.$executeRaw`
        DELETE FROM documents
        WHERE kb_id IN (SELECT id FROM knowledge_bases WHERE owner_dept_id = ANY(${testDepts}::uuid[]))
      `.catch(() => 0);
    await prisma.$executeRaw`
        DELETE FROM knowledge_bases WHERE owner_dept_id = ANY(${testDepts}::uuid[])
      `.catch(() => 0);
    await prisma.aclGroupMember
      .deleteMany({ where: { subjectId: { in: [PLATFORM, HR_ADMIN, HR_USER, RD_USER] } } })
      .catch(() => undefined);
    const removableGroups = [HR_SUBTREE, RD_SUBTREE, EXTRA_GROUP, ROOT_SUBTREE];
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
      .deleteMany({ where: { employeeId: { in: [PLATFORM, HR_ADMIN, HR_USER, RD_USER] } } })
      .catch(() => undefined);
    await prisma.employee
      .deleteMany({ where: { id: { in: [PLATFORM, HR_ADMIN, HR_USER, RD_USER] } } })
      .catch(() => undefined);
    for (let pass = 0; pass < 5; pass += 1) {
      const deleted = await prisma.$executeRaw`
          DELETE FROM departments d
          WHERE d.source = ${SOURCE}
            AND NOT EXISTS (SELECT 1 FROM departments child WHERE child.parent_id = d.id)
        `.catch(() => 0);
      if (deleted === 0) {
        break;
      }
    }
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, AclModule, AdminModule, AuditModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    acl = moduleRef.get(AclService);
    adminAccess = moduleRef.get(AdminAccessService);
    kbAdmin = moduleRef.get(KbAdminService);
    uploadObject = vi.fn().mockResolvedValue(undefined);
    const audit = moduleRef.get(AuditService);
    upload = new DocumentUploadService(
      {
        upload: uploadObject,
        delete: vi.fn().mockResolvedValue(undefined),
        download: vi.fn().mockResolvedValue(Buffer.from('')),
      } as unknown as ObjectStorage,
      new PrismaIngestRepository(prisma),
      { enqueueDocument: vi.fn().mockResolvedValue({ taskId: 'task-1' }) } as never,
      adminAccess,
      audit,
    );

    await cleanup();

    await prisma.department.createMany({
      data: [
        {
          id: ROOT_DEPT,
          parentId: null,
          path: '/kb-root',
          name: 'KB Root',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_DEPT,
          parentId: ROOT_DEPT,
          path: '/kb-root/hr',
          name: '人力资源部',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD_DEPT,
          parentId: ROOT_DEPT,
          path: '/kb-root/rd',
          name: '研发部',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: NOACL_DEPT,
          parentId: ROOT_DEPT,
          path: '/kb-root/noacl',
          name: '无组部门',
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employee.createMany({
      data: [
        {
          id: PLATFORM,
          unionId: 'kb-platform',
          name: '平台管理员',
          status: 'active',
          employeeNo: 'KB-001',
          email: 'platform@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_ADMIN,
          unionId: 'kb-hr-admin',
          name: 'HR 管理员',
          status: 'active',
          employeeNo: 'KB-002',
          email: 'hr-admin@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_USER,
          unionId: 'kb-hr-user',
          name: 'HR 员工',
          status: 'active',
          employeeNo: 'KB-003',
          email: 'hr-user@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD_USER,
          unionId: 'kb-rd-user',
          name: 'RD 员工',
          status: 'active',
          employeeNo: 'KB-004',
          email: 'rd-user@example.com',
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
        { employeeId: HR_USER, deptId: HR_DEPT, isPrimary: true },
        { employeeId: RD_USER, deptId: RD_DEPT, isPrimary: true },
      ],
    });
    await prisma.aclGroup.createMany({
      data: [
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
        { id: EXTRA_GROUP, type: 'group', refId: null, name: 'KB 机密组', classification: 2 },
        {
          id: ROOT_SUBTREE,
          type: 'dept_subtree',
          refId: ROOT_DEPT,
          name: '根部门（含子部门）',
          classification: 1,
        },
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
      ],
    });

    platform = (await acl.getUserAccessByUnionId('kb-platform'))!;
    hrAdmin = (await acl.getUserAccessByUnionId('kb-hr-admin'))!;
    hrUser = (await acl.getUserAccessByUnionId('kb-hr-user'))!;
    rdUser = (await acl.getUserAccessByUnionId('kb-rd-user'))!;

    const hrKb = await kbAdmin.create(platform, {
      name: 'HR 库',
      ownerDeptId: HR_DEPT,
      defaultPermission: 'read',
      classification: 1,
      aclGroupIds: [EXTRA_GROUP],
    });
    hrKbId = hrKb.id;
    const rdKb = await kbAdmin.create(platform, {
      name: 'RD 库',
      ownerDeptId: RD_DEPT,
      defaultPermission: 'read',
      classification: 1,
    });
    rdKbId = rdKb.id;
    const rootKb = await kbAdmin.create(platform, {
      name: '根部门库',
      ownerDeptId: ROOT_DEPT,
      defaultPermission: 'read',
      classification: 1,
    });
    rootKbId = rootKb.id;
    await prisma.knowledgeBase.create({
      data: {
        id: BROKEN_KB,
        name: '无 ACL 组库',
        ownerDeptId: NOACL_DEPT,
        defaultPermission: 'read',
        classification: 1,
        createdBy: PLATFORM,
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('detects platform and department-scoped knowledge admins', () => {
    expect(adminAccess.isPlatformAdmin(platform)).toBe(true);
    expect(adminAccess.isPlatformAdmin(hrAdmin)).toBe(false);
    expect(adminAccess.canManageKnowledgeBase(platform, '/kb-root/hr')).toBe(true);
    expect(adminAccess.canManageKnowledgeBase(hrAdmin, '/kb-root/hr')).toBe(true);
    expect(adminAccess.canManageKnowledgeBase(hrAdmin, '/kb-root/rd')).toBe(false);
    expect(adminAccess.canManageKnowledgeBase(hrUser, '/kb-root/hr')).toBe(false);
  });

  it('allows a knowledge admin to manage only their own department KB', async () => {
    const updated = await kbAdmin.update(hrAdmin, hrKbId, { classification: 2 });
    expect(updated.classification).toBe(2);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          actorId: HR_ADMIN,
          action: 'kb.update',
          resourceId: hrKbId,
          result: 'allowed',
        },
      }),
    ).not.toBeNull();

    await expect(kbAdmin.update(hrAdmin, rdKbId, { name: 'not allowed' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      kbAdmin.create(hrAdmin, {
        name: '跨部门库',
        ownerDeptId: RD_DEPT,
        defaultPermission: 'read',
        classification: 1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // ROOT is only an ancestor of HR, not a direct department, so it must not
    // widen the HR knowledge admin's scope.
    await expect(
      kbAdmin.update(hrAdmin, rootKbId, { name: 'ancestor only' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('audits direct management denials with the attempted resource', async () => {
    const missingDept = randomUUID();
    const before = await prisma.auditLog.count({
      where: { actorId: HR_ADMIN, action: 'admin.denied' },
    });

    await expect(
      kbAdmin.create(hrAdmin, {
        name: '未知部门库',
        ownerDeptId: missingDept,
        defaultPermission: 'read',
        classification: 1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      kbAdmin.update(hrAdmin, hrKbId, { ownerDeptId: missingDept }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(kbAdmin.list(hrAdmin)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const rows = await prisma.auditLog.findMany({
      where: { actorId: HR_ADMIN, action: 'admin.denied' },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows).toHaveLength(before + 3);
    expect(rows.some((row) => row.resourceId === hrKbId)).toBe(true);
    expect(rows.filter((row) => row.resourceId === null).length).toBeGreaterThanOrEqual(2);
  });

  it('rejects unknown ACL groups and departments', async () => {
    await expect(
      kbAdmin.create(platform, {
        name: '坏库',
        ownerDeptId: HR_DEPT,
        defaultPermission: 'read',
        classification: 1,
        aclGroupIds: ['00000000-0000-4000-8000-00000000bdff'],
      }),
    ).rejects.toMatchObject({ code: 'GROUP_NOT_FOUND' });

    await expect(
      kbAdmin.create(platform, {
        name: '坏库 2',
        ownerDeptId: '00000000-0000-4000-8000-00000000bdff',
        defaultPermission: 'read',
        classification: 1,
      }),
    ).rejects.toMatchObject({ code: 'DEPT_NOT_FOUND' });

    await expect(
      kbAdmin.create(platform, {
        name: '无组库',
        ownerDeptId: NOACL_DEPT,
        defaultPermission: 'read',
        classification: 1,
      }),
    ).rejects.toMatchObject({ code: 'KB_ACL_NOT_CONFIGURED' });
  });

  it('inherits the KB effective ACL when the upload has no explicit groups', async () => {
    const result = await upload.upload(
      {
        kbId: hrKbId,
        fileName: 'leave.md',
        fileType: 'md',
        buffer: Buffer.from('年假规定'),
        classification: 1,
      },
      hrAdmin,
    );

    const document = await prisma.document.findUniqueOrThrow({ where: { id: result.documentId } });
    expect(document.aclGroupIds.sort()).toEqual([HR_SUBTREE, EXTRA_GROUP].sort());
    expect(document.classification).toBe(1);
  });

  it('rejects a document whose classification exceeds the KB ceiling without writing', async () => {
    await kbAdmin.update(platform, hrKbId, { classification: 1 });
    const before = await prisma.document.count({ where: { kbId: hrKbId } });
    uploadObject.mockClear();

    await expect(
      upload.upload(
        {
          kbId: hrKbId,
          fileName: 'secret.md',
          fileType: 'md',
          buffer: Buffer.from('机密规定'),
          classification: 2,
        },
        platform,
      ),
    ).rejects.toMatchObject({ code: 'CLASSIFICATION_EXCEEDS_KB' });

    expect(uploadObject).not.toHaveBeenCalled();
    expect(await prisma.document.count({ where: { kbId: hrKbId } })).toBe(before);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: 'document.upload',
          resourceId: hrKbId,
          result: 'denied',
          reason: 'CLASSIFICATION_EXCEEDS_KB',
        },
      }),
    ).not.toBeNull();
  });

  it('rejects uploads from employees without a management role', async () => {
    await expect(
      upload.upload(
        {
          kbId: hrKbId,
          fileName: 'employee.md',
          fileType: 'md',
          buffer: Buffer.from('员工上传'),
          classification: 1,
        },
        hrUser,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      upload.upload(
        {
          kbId: hrKbId,
          fileName: 'rd.md',
          fileType: 'md',
          buffer: Buffer.from('跨部门上传'),
          classification: 1,
        },
        rdUser,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const denied = await prisma.auditLog.findMany({
      where: { action: 'document.upload', resourceId: hrKbId, result: 'denied' },
    });
    expect(denied.length).toBeGreaterThanOrEqual(2);
  });

  it('accepts an explicit document ACL after validating the group exists', async () => {
    const result = await upload.upload(
      {
        kbId: hrKbId,
        fileName: 'explicit.md',
        fileType: 'md',
        buffer: Buffer.from('显式 ACL'),
        classification: 1,
        aclGroupIds: [EXTRA_GROUP],
      },
      platform,
    );
    const document = await prisma.document.findUniqueOrThrow({ where: { id: result.documentId } });
    expect(document.aclGroupIds).toEqual([EXTRA_GROUP]);

    await expect(
      upload.upload(
        {
          kbId: hrKbId,
          fileName: 'bad-acl.md',
          fileType: 'md',
          buffer: Buffer.from('坏 ACL'),
          classification: 1,
          aclGroupIds: ['00000000-0000-4000-8000-00000000bdff'],
        },
        platform,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ACL_GROUP' });

    await expect(
      upload.upload(
        {
          kbId: BROKEN_KB,
          fileName: 'broken.md',
          fileType: 'md',
          buffer: Buffer.from('无默认 ACL'),
          classification: 1,
          aclGroupIds: [EXTRA_GROUP],
        },
        platform,
      ),
    ).rejects.toMatchObject({ code: 'KB_ACL_NOT_CONFIGURED' });
  });
});
