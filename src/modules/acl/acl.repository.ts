import type { AccessDepartment, AccessGroup, DocumentAcl } from './acl.types';

export interface AclEmployee {
  id: string;
  unionId: string;
  name: string;
  status: 'active' | 'left';
}

export const ACL_REPOSITORY = Symbol('ACL_REPOSITORY');

export interface AclRepository {
  findEmployeeByUnionId(unionId: string): Promise<AclEmployee | null>;
  findEmployeeById(employeeId: string): Promise<AclEmployee | null>;
  /** The employee's departments plus every ancestor department. */
  findDepartmentClosure(employeeId: string): Promise<AccessDepartment[]>;
  /** Departments the employee is directly assigned to. */
  findDirectDepartments(employeeId: string): Promise<AccessDepartment[]>;
  /** Every ACL group the employee belongs to, including nested groups. */
  findGroups(employeeId: string, departmentIds: string[]): Promise<AccessGroup[]>;
  findDocument(documentId: string): Promise<DocumentAcl | null>;
}
