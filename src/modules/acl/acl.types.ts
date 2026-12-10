export type AclGroupType = 'dept' | 'dept_subtree' | 'group' | 'user';

export interface AccessGroup {
  id: string;
  type: AclGroupType;
  name: string;
  classification: number;
}

export interface AccessDepartment {
  id: string;
  path: string;
  name: string;
}

export interface UserAccess {
  employeeId: string;
  unionId: string;
  name: string;
  status: 'active' | 'left';
  /** Own departments plus every ancestor (group expansion). */
  departments: AccessDepartment[];
  /** Departments the employee is directly assigned to (admin scope). */
  directDepartments: AccessDepartment[];
  groups: AccessGroup[];
  /** Highest group classification; 0 when the employee has no groups. */
  clearance: number;
}

export interface DocumentAcl {
  id: string;
  kbId: string;
  title: string;
  classification: number;
  aclGroupIds: string[];
}

export type AccessReasonCode =
  'EMPLOYEE_INACTIVE' | 'ACL_GROUP_MISMATCH' | 'CLASSIFICATION_TOO_LOW';

export interface AccessReason {
  code: AccessReasonCode;
  message: string;
}

export interface AccessDecision {
  allowed: boolean;
  reasons: AccessReason[];
}
