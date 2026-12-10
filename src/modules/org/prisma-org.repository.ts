import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  OrgIncrementalInput,
  OrgIncrementalReport,
  OrgSyncReport,
  OrgSyncRepository,
} from './org.repository';
import type { DirectoryEmployee, DirectoryGroup, OrgDirectory } from './org-directory';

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
        const employeeIds = await this.upsertEmployees(
          tx,
          directory.source,
          directory.employees,
          syncedAt,
        );
        await this.replaceDepartmentMemberships(
          tx,
          directory.source,
          directory.employees,
          employeeIds,
          departmentPaths(directory),
        );
        await this.retireMissingEmployees(tx, directory.source, directory.employees, syncedAt);
        const groupIds = await this.upsertGroups(tx, directory, departmentIds, employeeIds);
        await this.replaceGroupMembers(tx, directory, groupIds, departmentIds, employeeIds);
        await this.pruneLeftEmployeeMemberships(tx, directory.source);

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

  async applyEmployeeChanges(input: OrgIncrementalInput): Promise<OrgIncrementalReport> {
    if (input.employees.length === 0 && input.removedEmployeeUnionIds.length === 0) {
      return { employees: 0, removed: 0 };
    }

    const syncedAt = new Date();

    return this.prisma.$transaction(
      async (tx) => {
        const employeeIds = await this.upsertEmployees(tx, input.source, input.employees, syncedAt);
        await this.replaceDepartmentMemberships(
          tx,
          input.source,
          input.employees,
          employeeIds,
          input.departmentPaths,
        );
        await this.retireEmployeesByUnionId(
          tx,
          input.source,
          input.removedEmployeeUnionIds,
          syncedAt,
        );
        await this.upsertUserGroups(tx, input.employees, employeeIds);
        await this.pruneLeftEmployeeMemberships(tx, input.source);

        return {
          employees: input.employees.length,
          removed: input.removedEmployeeUnionIds.length,
        };
      },
      { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 10_000 },
    );
  }

  async inspect(directory: OrgDirectory): Promise<string[]> {
    const drifts: string[] = [];
    const source = directory.source;

    const dbDepartments = await this.prisma.department.findMany({
      where: { source },
      select: { id: true, path: true, name: true },
    });
    const departmentsByPath = new Map(
      dbDepartments.map((department) => [department.path, department]),
    );
    // Departments removed from HR are retained: a knowledge base may still be
    // owned by the department, and deleting it would cascade into KB/ACL rows.
    // Only a department that should exist but does not counts as drift.
    for (const department of directory.departments) {
      const row = departmentsByPath.get(department.path);
      if (!row) {
        drifts.push(`missing department ${department.path}`);
      } else if (row.name !== department.name) {
        drifts.push(`department ${department.path} name drifted`);
      }
    }

    const dbEmployees = await this.prisma.employee.findMany({
      where: { source },
      select: { id: true, unionId: true, status: true },
    });
    const employeesByUnionId = new Map(dbEmployees.map((employee) => [employee.unionId, employee]));
    for (const employee of directory.employees) {
      const row = employeesByUnionId.get(employee.unionId);
      if (!row) {
        drifts.push(`missing employee ${employee.unionId}`);
      } else if (row.status !== employee.status) {
        drifts.push(`employee ${employee.unionId} status drifted`);
      }
    }
    // Departures stay in the table with status=left for audit; only an extra
    // active employee means a previous snapshot was not retired.
    const snapshotUnionIds = new Set(directory.employees.map((employee) => employee.unionId));
    for (const employee of dbEmployees) {
      if (!snapshotUnionIds.has(employee.unionId) && employee.status === 'active') {
        drifts.push(`unexpected active employee ${employee.unionId}`);
      }
    }

    drifts.push(
      ...(await this.inspectMemberships(directory, dbDepartments, dbEmployees)),
      ...(await this.inspectGroups(directory, dbDepartments, dbEmployees)),
    );
    return drifts;
  }

  private async inspectMemberships(
    directory: OrgDirectory,
    dbDepartments: { id: string; path: string }[],
    dbEmployees: { id: string; unionId: string }[],
  ): Promise<string[]> {
    const drifts: string[] = [];
    const pathByCode = departmentPaths(directory);
    const pathById = new Map(dbDepartments.map((department) => [department.id, department.path]));
    const unionById = new Map(dbEmployees.map((employee) => [employee.id, employee.unionId]));
    const employeeIds = dbEmployees.map((employee) => employee.id);
    if (employeeIds.length === 0) {
      return drifts;
    }

    const rows = await this.prisma.employeeDepartment.findMany({
      where: { employeeId: { in: employeeIds } },
      select: { employeeId: true, deptId: true, isPrimary: true },
    });
    const actual = new Set(
      rows.map(
        (row) =>
          `${unionById.get(row.employeeId) ?? row.employeeId}:${pathById.get(row.deptId) ?? row.deptId}:${row.isPrimary}`,
      ),
    );
    const expected = new Set(
      directory.employees.flatMap((employee) =>
        employee.departments.map(
          (membership) =>
            `${employee.unionId}:${pathByCode.get(membership.code) ?? membership.code}:${membership.isPrimary}`,
        ),
      ),
    );

    if (actual.size !== expected.size) {
      drifts.push(`membership count: expected ${expected.size}, found ${actual.size}`);
    }
    for (const key of expected) {
      if (!actual.has(key)) {
        drifts.push(`missing membership ${key}`);
      }
    }
    for (const key of actual) {
      if (!expected.has(key)) {
        drifts.push(`stale membership ${key}`);
      }
    }

    return drifts;
  }

  private async inspectGroups(
    directory: OrgDirectory,
    dbDepartments: { id: string; path: string }[],
    dbEmployees: { id: string; unionId: string }[],
  ): Promise<string[]> {
    const drifts: string[] = [];
    const employeeIdByUnionId = new Map(
      dbEmployees.map((employee) => [employee.unionId, employee.id]),
    );
    const departmentIdByPath = new Map(
      dbDepartments.map((department) => [department.path, department.id]),
    );
    const pathByCode = departmentPaths(directory);
    const manualNames = directory.groups
      .filter((group) => group.type === 'group')
      .map((group) => group.name);

    const dbGroups = await this.prisma.aclGroup.findMany({
      where: {
        OR: [
          {
            type: { in: ['dept', 'dept_subtree'] },
            refId: { in: dbDepartments.map((department) => department.id) },
          },
          { type: 'user', refId: { in: dbEmployees.map((employee) => employee.id) } },
          { type: 'group', name: { in: manualNames }, refId: null },
        ],
      },
      select: { id: true, type: true, refId: true, name: true, classification: true },
    });

    if (dbGroups.length < directory.groups.length) {
      // Extra user groups belong to historical leavers kept for audit; the
      // per-group loop below still catches every missing/mismatched group.
      drifts.push(`group count: expected ${directory.groups.length}, found ${dbGroups.length}`);
    }

    const manualGroups = dbGroups.filter((group) => group.type === 'group');
    const members = await this.prisma.aclGroupMember.findMany({
      where: { groupId: { in: manualGroups.map((group) => group.id) } },
      select: { groupId: true, subjectType: true, subjectId: true },
    });

    for (const group of directory.groups) {
      const dbGroup = dbGroups.find((row) => {
        if (group.type === 'group') {
          return row.type === 'group' && row.name === group.name;
        }
        const refId =
          group.type === 'user'
            ? employeeIdByUnionId.get(group.refKey ?? '')
            : departmentIdByPath.get(pathByCode.get(group.refKey ?? '') ?? '');
        return row.type === group.type && row.refId === refId;
      });

      if (!dbGroup) {
        drifts.push(`missing group ${group.type}:${group.name}`);
        continue;
      }
      if (dbGroup.name !== group.name || dbGroup.classification !== group.classification) {
        drifts.push(`group ${group.type}:${group.name} drifted`);
      }

      if (group.type === 'group') {
        const expected = new Set([
          ...group.memberUnionIds.map((unionId) => {
            const employeeId = employeeIdByUnionId.get(unionId);
            return `employee:${employeeId ?? unionId}`;
          }),
          ...group.memberDepartmentCodes.map((code) => {
            const deptId = departmentIdByPath.get(pathByCode.get(code) ?? '');
            return `dept:${deptId ?? code}`;
          }),
        ]);
        const actual = new Set(
          members
            .filter((member) => member.groupId === dbGroup.id)
            .map((member) => `${member.subjectType}:${member.subjectId}`),
        );
        if (expected.size !== actual.size || [...expected].some((key) => !actual.has(key))) {
          drifts.push(`group ${group.name} members drifted`);
        }
      }
    }

    return drifts;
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
    source: string,
    employees: DirectoryEmployee[],
    syncedAt: Date,
  ): Promise<Map<string, string>> {
    const ids = new Map<string, string>();

    for (const employee of employees) {
      const existing = await tx.employee.findUnique({
        where: { unionId: employee.unionId },
        select: { id: true, source: true },
      });
      if (existing && existing.source !== source) {
        throw new Error(
          `employee ${employee.unionId} belongs to source ${existing.source}, not ${source}`,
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
              source,
              syncedAt,
            },
            select: { id: true },
          });
      ids.set(employee.unionId, row.id);
    }

    return ids;
  }

  private async upsertUserGroups(
    tx: Prisma.TransactionClient,
    employees: DirectoryEmployee[],
    employeeIds: Map<string, string>,
  ): Promise<void> {
    for (const employee of employees) {
      const employeeId = employeeIds.get(employee.unionId);
      if (!employeeId) {
        throw new Error(`employee ${employee.unionId} was not upserted`);
      }
      await tx.$queryRaw`
        INSERT INTO acl_groups (type, ref_id, name, classification)
        VALUES ('user', ${employeeId}::uuid, ${employee.name}, 0)
        ON CONFLICT (type, ref_id) WHERE ref_id IS NOT NULL
        DO UPDATE SET name = EXCLUDED.name
      `;
    }
  }

  private async replaceDepartmentMemberships(
    tx: Prisma.TransactionClient,
    source: string,
    employees: DirectoryEmployee[],
    employeeIds: Map<string, string>,
    pathByCode: Map<string, string>,
  ): Promise<void> {
    const ids = [...employeeIds.values()];
    if (ids.length === 0) {
      return;
    }

    await tx.employeeDepartment.deleteMany({ where: { employeeId: { in: ids } } });

    const departmentIds = new Map(
      (
        await tx.department.findMany({
          where: { source },
          select: { id: true, path: true },
        })
      ).map((department) => [department.path, department.id]),
    );

    const rows: { employeeId: string; deptId: string; isPrimary: boolean }[] = [];
    for (const employee of employees) {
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
    source: string,
    employees: DirectoryEmployee[],
    syncedAt: Date,
  ): Promise<void> {
    const unionIds = employees.map((employee) => employee.unionId);
    const stale = await tx.employee.findMany({
      where: { source, status: 'active', unionId: { notIn: unionIds } },
      select: { id: true },
    });
    await this.retireEmployees(
      tx,
      stale.map((employee) => employee.id),
      syncedAt,
    );
  }

  private async retireEmployeesByUnionId(
    tx: Prisma.TransactionClient,
    source: string,
    unionIds: string[],
    syncedAt: Date,
  ): Promise<void> {
    if (unionIds.length === 0) {
      return;
    }
    const stale = await tx.employee.findMany({
      where: { source, unionId: { in: unionIds } },
      select: { id: true },
    });
    await this.retireEmployees(
      tx,
      stale.map((employee) => employee.id),
      syncedAt,
    );
  }

  private async retireEmployees(
    tx: Prisma.TransactionClient,
    employeeIds: string[],
    syncedAt: Date,
  ): Promise<void> {
    if (employeeIds.length === 0) {
      return;
    }
    await tx.employee.updateMany({
      where: { id: { in: employeeIds } },
      data: { status: 'left', syncedAt },
    });
    await tx.employeeDepartment.deleteMany({ where: { employeeId: { in: employeeIds } } });
  }

  /**
   * Manual-group rows survive a transfer/leaver unless the fixture re-lists the
   * group; delete employee subjects for every left employee of this source so
   * a stale membership cannot outlive the employee's active status.
   */
  private async pruneLeftEmployeeMemberships(
    tx: Prisma.TransactionClient,
    source: string,
  ): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM acl_group_members m
      USING employees e
      WHERE m.subject_type = 'employee'
        AND m.subject_id = e.id
        AND e.source = ${source}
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

function departmentPaths(directory: OrgDirectory): Map<string, string> {
  return new Map(directory.departments.map((department) => [department.code, department.path]));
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
