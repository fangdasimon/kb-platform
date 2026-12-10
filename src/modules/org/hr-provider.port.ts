export type HrEmployeeStatus = 'active' | 'left';

export interface HrDepartmentRecord {
  code: string;
  parentCode: string | null;
  name: string;
  classification: number;
}

export interface HrEmployeeDepartmentRecord {
  code: string;
  isPrimary: boolean;
}

export interface HrEmployeeRecord {
  unionId: string;
  employeeNo: string;
  name: string;
  email: string | null;
  title: string | null;
  status: HrEmployeeStatus;
  departments: HrEmployeeDepartmentRecord[];
}

export interface HrGroupRecord {
  name: string;
  classification: number;
  employeeUnionIds: string[];
  departmentCodes: string[];
}

export interface HrChangeRecord {
  revision: number;
  capturedAt: string;
  departments: HrDepartmentRecord[];
  employees: HrEmployeeRecord[];
  groups: HrGroupRecord[];
  removedEmployeeUnionIds: string[];
}

export interface HrSnapshot {
  source: string;
  revision: number;
  capturedAt: string;
  departments: HrDepartmentRecord[];
  employees: HrEmployeeRecord[];
  groups: HrGroupRecord[];
  changes: HrChangeRecord[];
}

export interface HrChangeSet {
  source: string;
  revision: number;
  capturedAt: string;
  departments: HrDepartmentRecord[];
  employees: HrEmployeeRecord[];
  groups: HrGroupRecord[];
  removedEmployeeUnionIds: string[];
}

export interface HrProvider {
  fetchSnapshot(): Promise<HrSnapshot>;
  /** Changes after `sinceRevision`; the returned revision is the source cursor. */
  fetchChanges(sinceRevision: number): Promise<HrChangeSet>;
}

export const HR_PROVIDER = Symbol('HR_PROVIDER');
