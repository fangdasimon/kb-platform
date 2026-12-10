import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import type { OrgSyncReport, OrgSyncRepository } from './org.repository';
import type { DirectoryGroup, OrgDirectory } from './org-directory';

const TRANSACTION_TIMEOUT_MS = 60_000;

@Injectable()
export class PrismaOrgRepository implements OrgSyncRepository {
  constructor(private readonly prisma: PrismaService) {}

  async applyFull(directory: OrgDirectory): Promise<OrgSyncReport> {
    if (directory.employees.length === 0) {
      throw new Error('refusing to apply an empty organisation snapshot');
    }

    const syncedAt = new Date();

    return this.prisma.$transaction(
      async (tx) => {
        const departmentIds = await this.upsertDepartments(tx, directory, syncedAt);
        const employeeIds = await this.upsertEmployees(tx, directory, syncedAt);
        await this.replaceDepartmentMemberships(tx, directory, employeeIds);
        await this.retireMissingEmployees(tx, directory, syncedAt);
        const groupIds = await this.upsertGroups(tx, directory, departmentIds, employeeIds);
        await this.replaceGroupMembers(tx, directory, groupIds, departmentIds, employeeIds);
        await this.pruneLeftEmployeeMemberships(tx, directory);

        return {
          source: directory.source,
          departments: directory.departments.length,
          employees: directory.employees.length,
          active: directory.employees.filter((employee) => employee.status === 'active').length,
          left: directory.employees.filter((employee) => employee.status === 'left').length,
          groups: groupIds.size,
        };
      },
      { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 10_000 },
    );
  }

  private async upsertDepartments(
    tx: Prisma.TransactionClient,
    directory: OrgDirectory,
    syncedAt: Date,
  ): Promise<Map<string, string>> {
    const ids = new Map<string, string>();

    for (const department of directory.departments) {
      const existing = await tx.department.findUnique({
        where: { path: department.path },
        select: { id: true, source: true },
      });
      if (existing && existing.source !== directory.source) {
        throw new Error(
          `department path ${department.path} belongs to source ${existing.source}, not ${directory.source}`,
        );
      }

      const row = existing
        ? await tx.department.update({
            where: { id: existing.id },
            data: { name: department.name, syncedAt },
            select: { id: true },
          })
        : await tx.department.create({
            data: {
              path: department.path,
              name: department.name,
              source: directory.source,
              syncedAt,
            },
            select: { id: true },
          });
      ids.set(department.code, row.id);
    }

    for (const department of directory.departments) {
      const id = ids.get(department.code);
      if (!id) {
        throw new Error(`department ${department.code} was not upserted`);
      }
      const parentId = department.parentCode ? ids.get(department.parentCode) : null;
      if (department.parentCode && !parentId) {
        throw new Error(`unknown department reference: ${department.parentCode}`);
      }
      await tx.department.update({ where: { id }, data: { parentId } });
    }

    return ids;
  }

  private async upsertEmployees(
    tx: Prisma.TransactionClient,
    directory: OrgDirectory,
    syncedAt: Date,
  ): Promise<Map<string, string>> {
    const ids = new Map<string, string>();

    for (const employee of directory.employees) {
      const existing = await tx.employee.findUnique({
        where: { unionId: employee.unionId },
        select: { id: true, source: true },
      });
      if (existing && existing.source !== directory.source) {
        throw new Error(
          `employee ${employee.unionId} belongs to source ${existing.source}, not ${directory.source}`,
        );
      }

      const row = existing
        ? await tx.employee.update({
            where: { id: existing.id },
            data: {
              employeeNo: employee.employeeNo,
              name: employee.name,
              email: employee.email,
              title: employee.title,
              status: employee.status,
              syncedAt,
            },
            select: { id: true },
          })
        : await tx.employee.create({
            data: {
              unionId: employee.unionId,
              employeeNo: employee.employeeNo,
              name: employee.name,
              email: employee.email,
              title: employee.title,
              status: employee.status,
              source: directory.source,
              syncedAt,
            },
            select: { id: true },
          });
      ids.set(employee.unionId, row.id);
    }

    return ids;
  }

  private async replaceDepartmentMemberships(
    tx: Prisma.TransactionClient,
    directory: OrgDirectory,
    employeeIds: Map<string, string>,
  ): Promise<void> {
    const ids = [...employeeIds.values()];
    if (ids.length === 0) {
      return;
    }

    await tx.employeeDepartment.deleteMany({ where: { employeeId: { in: ids } } });

    const departmentIds = new Map(
      (
        await tx.department.findMany({
          where: { source: directory.source },
          select: { id: true, path: true },
        })
      ).map((department) => [department.path, department.id]),
    );
    const pathByCode = new Map(
      directory.departments.map((department) => [department.code, department.path]),
    );

    const rows: { employeeId: string; deptId: string; isPrimary: boolean }[] = [];
    for (const employee of directory.employees) {
      const employeeId = employeeIds.get(employee.unionId);
      if (!employeeId) {
        throw new Error(`employee ${employee.unionId} was not upserted`);
      }
      for (const membership of employee.departments) {
        const path = pathByCode.get(membership.code);
        const deptId = path ? departmentIds.get(path) : undefined;
        if (!deptId) {
          throw new Error(`unknown department reference: ${membership.code}`);
        }
        rows.push({ employeeId, deptId, isPrimary: membership.isPrimary });
      }
    }

    if (rows.length > 0) {
      await tx.employeeDepartment.createMany({ data: rows });
    }
  }

  private async retireMissingEmployees(
    tx: Prisma.TransactionClient,
    directory: OrgDirectory,
    syncedAt: Date,
  ): Promise<void> {
    const unionIds = directory.employees.map((employee) => employee.unionId);
    const stale = await tx.employee.findMany({
      where: { source: directory.source, status: 'active', unionId: { notIn: unionIds } },
      select: { id: true },
    });
    if (stale.length === 0) {
      return;
    }

    const staleIds = stale.map((employee) => employee.id);
    await tx.employee.updateMany({
      where: { id: { in: staleIds } },
      data: { status: 'left', syncedAt },
    });
    await tx.employeeDepartment.deleteMany({ where: { employeeId: { in: staleIds } } });
  }

  /**
   * Manual-group rows survive a transfer/leaver unless the fixture re-lists the
   * group; delete employee subjects for every left employee of this source so
   * a stale membership cannot outlive the employee's active status.
   */
  private async pruneLeftEmployeeMemberships(
    tx: Prisma.TransactionClient,
    directory: OrgDirectory,
  ): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM acl_group_members m
      USING employees e
      WHERE m.subject_type = 'employee'
        AND m.subject_id = e.id
        AND e.source = ${directory.source}
        AND e.status = 'left'
    `;
  }

  private async upsertGroups(
    tx: Prisma.TransactionClient,
    directory: OrgDirectory,
    departmentIds: Map<string, string>,
    employeeIds: Map<string, string>,
  ): Promise<Map<string, string>> {
    const ids = new Map<string, string>();

    for (const group of directory.groups) {
      const refId = resolveGroupRef(group, departmentIds, employeeIds);
      const rows =
        group.type === 'group'
          ? await tx.$queryRaw<{ id: string }[]>`
              INSERT INTO acl_groups (type, ref_id, name, classification)
              VALUES (${group.type}, NULL, ${group.name}, ${group.classification})
              ON CONFLICT (type, name) WHERE ref_id IS NULL
              DO UPDATE SET classification = EXCLUDED.classification
              RETURNING id
            `
          : await tx.$queryRaw<{ id: string }[]>`
              INSERT INTO acl_groups (type, ref_id, name, classification)
              VALUES (${group.type}, ${refId}::uuid, ${group.name}, ${group.classification})
              ON CONFLICT (type, ref_id) WHERE ref_id IS NOT NULL
              DO UPDATE SET name = EXCLUDED.name, classification = EXCLUDED.classification
              RETURNING id
            `;

      const id = rows[0]?.id;
      if (!id) {
        throw new Error(`failed to upsert ACL group ${group.key}`);
      }
      ids.set(group.key, id);
    }

    return ids;
  }

  private async replaceGroupMembers(
    tx: Prisma.TransactionClient,
    directory: OrgDirectory,
    groupIds: Map<string, string>,
    departmentIds: Map<string, string>,
    employeeIds: Map<string, string>,
  ): Promise<void> {
    const manual = directory.groups.filter((group) => group.type === 'group');
    const manualIds = manual
      .map((group) => groupIds.get(group.key))
      .filter((id): id is string => Boolean(id));
    if (manualIds.length === 0) {
      return;
    }

    await tx.aclGroupMember.deleteMany({ where: { groupId: { in: manualIds } } });

    const rows: { groupId: string; subjectType: string; subjectId: string }[] = [];
    for (const group of manual) {
      const groupId = groupIds.get(group.key);
      if (!groupId) {
        throw new Error(`ACL group ${group.key} was not upserted`);
      }
      for (const unionId of group.memberUnionIds) {
        const employeeId = employeeIds.get(unionId);
        if (!employeeId) {
          throw new Error(`unknown employee reference: ${unionId}`);
        }
        rows.push({ groupId, subjectType: 'employee', subjectId: employeeId });
      }
      for (const code of group.memberDepartmentCodes) {
        const departmentId = departmentIds.get(code);
        if (!departmentId) {
          throw new Error(`unknown department reference: ${code}`);
        }
        rows.push({ groupId, subjectType: 'dept', subjectId: departmentId });
      }
    }

    if (rows.length > 0) {
      await tx.aclGroupMember.createMany({ data: rows });
    }
  }
}

function resolveGroupRef(
  group: DirectoryGroup,
  departmentIds: Map<string, string>,
  employeeIds: Map<string, string>,
): string | null {
  if (group.type === 'group') {
    return null;
  }
  if (!group.refKey) {
    throw new Error(`ACL group ${group.key} is missing its reference`);
  }

  const id =
    group.type === 'user' ? employeeIds.get(group.refKey) : departmentIds.get(group.refKey);
  if (!id) {
    throw new Error(`unknown ${group.type} reference: ${group.refKey}`);
  }
  return id;
}
