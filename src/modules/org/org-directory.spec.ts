import { describe, expect, it } from 'vitest';

import type { HrSnapshot } from './hr-provider.port';
import { MockHrProvider } from './mock/mock-hr.provider';
import { buildOrgDirectory } from './org-directory';

describe('buildOrgDirectory', () => {
  it('maps fixture departments into stable paths and three-level ACL groups', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();
    const directory = buildOrgDirectory(snapshot);

    expect(directory.departments).toHaveLength(snapshot.departments.length);
    const root = directory.departments.find((department) => department.code === 'company');
    expect(root?.path).toBe('/company');
    const rd = directory.departments.find((department) => department.code === 'rd');
    expect(rd?.path).toBe('/company/rd-center/rd');

    const deptGroups = directory.groups.filter((group) => group.type === 'dept');
    const subtreeGroups = directory.groups.filter((group) => group.type === 'dept_subtree');
    const userGroups = directory.groups.filter((group) => group.type === 'user');
    const manualGroups = directory.groups.filter((group) => group.type === 'group');
    expect(deptGroups).toHaveLength(snapshot.departments.length);
    expect(subtreeGroups).toHaveLength(snapshot.departments.length);
    expect(userGroups).toHaveLength(snapshot.employees.length);
    expect(manualGroups).toHaveLength(3);
  });

  it('uses the HRBP group clearance to model the SPEC 3.3 example', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();
    const directory = buildOrgDirectory(snapshot);

    const hr = directory.groups.find(
      (group) => group.type === 'dept' && group.name === '人力资源部',
    );
    expect(hr?.classification).toBe(1);
    const hrbp = directory.groups.find(
      (group) => group.type === 'group' && group.name === 'HRBP 组',
    );
    expect(hrbp?.classification).toBe(2);
    expect(hrbp?.memberUnionIds).toContain('mock-029');
  });

  it('drops memberships for employees marked as left', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();
    const directory = buildOrgDirectory(snapshot);

    const leaver = snapshot.employees.find((employee) => employee.status === 'left');
    if (!leaver) {
      throw new Error('fixture has no leaver');
    }
    const mapped = directory.employees.find((employee) => employee.unionId === leaver.unionId);
    expect(mapped?.status).toBe('left');
    expect(mapped?.departments).toHaveLength(0);
  });

  it('rejects snapshots with duplicate department codes', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();
    const broken: HrSnapshot = structuredClone(snapshot);
    const duplicated = broken.departments[0];
    if (!duplicated) {
      throw new Error('fixture has no departments');
    }
    broken.departments.push({ ...duplicated });

    expect(() => buildOrgDirectory(broken)).toThrow(/duplicate department code/i);
  });
});
