import type { HrSnapshot } from './hr-provider.port';

export type DirectoryGroupType = 'dept' | 'dept_subtree' | 'group' | 'user';

export interface DirectoryDepartment {
  code: string;
  parentCode: string | null;
  path: string;
  name: string;
  classification: number;
}

export interface DirectoryEmployeeDepartment {
  code: string;
  isPrimary: boolean;
}

export interface DirectoryEmployee {
  unionId: string;
  employeeNo: string;
  name: string;
  email: string | null;
  title: string | null;
  status: 'active' | 'left';
  departments: DirectoryEmployeeDepartment[];
}

export interface DirectoryGroup {
  /** Stable logical key; the repository resolves it to a database UUID. */
  key: string;
  type: DirectoryGroupType;
  /** Department code for dept/dept_subtree, union id for user, null for group. */
  refKey: string | null;
  name: string;
  classification: number;
  memberUnionIds: string[];
  memberDepartmentCodes: string[];
}

export interface OrgDirectory {
  source: string;
  revision: number;
  capturedAt: string;
  departments: DirectoryDepartment[];
  employees: DirectoryEmployee[];
  groups: DirectoryGroup[];
}

/**
 * Normalises an HR snapshot into the rows the sync writes. Department paths are
 * derived from the fixture tree and are the stable natural key for departments;
 * ACL groups are materialised for every department, subtree, employee and
 * manual group so retrieval can filter on plain UUID arrays.
 */
export function buildOrgDirectory(snapshot: HrSnapshot): OrgDirectory {
  const departments = buildDepartments(snapshot);
  const employees = buildEmployees(snapshot);

  const groups: DirectoryGroup[] = [];
  for (const department of departments) {
    groups.push({
      key: `dept:${department.code}`,
      type: 'dept',
      refKey: department.code,
      name: department.name,
      classification: department.classification,
      memberUnionIds: [],
      memberDepartmentCodes: [],
    });
    groups.push({
      key: `dept_subtree:${department.code}`,
      type: 'dept_subtree',
      refKey: department.code,
      name: `${department.name}（含子部门）`,
      classification: department.classification,
      memberUnionIds: [],
      memberDepartmentCodes: [],
    });
  }

  const activeUnionIds = new Set(
    employees
      .filter((employee) => employee.status === 'active')
      .map((employee) => employee.unionId),
  );
  for (const employee of employees) {
    groups.push({
      key: `user:${employee.unionId}`,
      type: 'user',
      refKey: employee.unionId,
      name: employee.name,
      classification: 0,
      memberUnionIds: [],
      memberDepartmentCodes: [],
    });
  }

  const groupNames = new Set<string>();
  for (const group of snapshot.groups) {
    if (groupNames.has(group.name)) {
      throw new Error(`duplicate group name: ${group.name}`);
    }
    groupNames.add(group.name);
    groups.push({
      key: `group:${group.name}`,
      type: 'group',
      refKey: null,
      name: group.name,
      classification: group.classification,
      memberUnionIds: group.employeeUnionIds.filter((unionId) => activeUnionIds.has(unionId)),
      memberDepartmentCodes: group.departmentCodes,
    });
  }

  return {
    source: snapshot.source,
    revision: snapshot.revision,
    capturedAt: snapshot.capturedAt,
    departments,
    employees,
    groups,
  };
}

function buildDepartments(snapshot: HrSnapshot): DirectoryDepartment[] {
  const byCode = new Map(snapshot.departments.map((department) => [department.code, department]));
  if (byCode.size !== snapshot.departments.length) {
    throw new Error('duplicate department code in HR snapshot');
  }

  const paths = new Map<string, string>();
  const visiting = new Set<string>();
  const pathFor = (code: string): string => {
    const cached = paths.get(code);
    if (cached) {
      return cached;
    }
    const department = byCode.get(code);
    if (!department) {
      throw new Error(`unknown department reference: ${code}`);
    }
    if (visiting.has(code)) {
      throw new Error(`department cycle at ${code}`);
    }
    visiting.add(code);
    const path = department.parentCode ? `${pathFor(department.parentCode)}/${code}` : `/${code}`;
    visiting.delete(code);
    paths.set(code, path);
    return path;
  };

  return snapshot.departments.map((department) => ({
    code: department.code,
    parentCode: department.parentCode,
    path: pathFor(department.code),
    name: department.name,
    classification: department.classification,
  }));
}

function buildEmployees(snapshot: HrSnapshot): DirectoryEmployee[] {
  const unionIds = new Set<string>();
  const employeeNumbers = new Set<string>();

  return snapshot.employees.map((employee) => {
    if (unionIds.has(employee.unionId)) {
      throw new Error(`duplicate employee union id: ${employee.unionId}`);
    }
    if (employeeNumbers.has(employee.employeeNo)) {
      throw new Error(`duplicate employee number: ${employee.employeeNo}`);
    }
    unionIds.add(employee.unionId);
    employeeNumbers.add(employee.employeeNo);

    return {
      unionId: employee.unionId,
      employeeNo: employee.employeeNo,
      name: employee.name,
      email: employee.email,
      title: employee.title,
      status: employee.status,
      // A leaver keeps the employee row for audit but loses every group, so
      // group expansion can never grant access after the sync.
      departments:
        employee.status === 'active'
          ? employee.departments.map((membership) => ({
              code: membership.code,
              isPrimary: membership.isPrimary,
            }))
          : [],
    };
  });
}
