import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { MockHrProvider } from './mock-hr.provider';

async function writeFixture(fixture: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kb-hr-fixture-'));
  const path = join(dir, 'org.json');
  await writeFile(path, JSON.stringify(fixture));
  return path;
}

function departmentDepth(
  code: string,
  byCode: Map<string, { code: string; parentCode: string | null }>,
): number {
  let depth = 1;
  let current = byCode.get(code);
  const seen = new Set<string>();
  while (current?.parentCode) {
    if (seen.has(current.parentCode)) {
      throw new Error(`department cycle at ${current.parentCode}`);
    }
    seen.add(current.parentCode);
    depth += 1;
    current = byCode.get(current.parentCode);
    if (!current) {
      throw new Error(`missing parent ${current}`);
    }
  }
  return depth;
}

describe('MockHrProvider', () => {
  const tempPaths: string[] = [];

  afterEach(async () => {
    await Promise.all(tempPaths.map((path) => rm(path, { force: true })));
    tempPaths.length = 0;
  });

  it('loads the bundled fixture with 3 levels, 40 people, 1 leaver, 2 project groups and HRBP', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();

    expect(snapshot.source).toBe('hr-mock');
    expect(snapshot.departments).toHaveLength(14);
    expect(snapshot.employees).toHaveLength(40);
    expect(snapshot.employees.filter((employee) => employee.status === 'left')).toHaveLength(1);
    expect(snapshot.groups).toHaveLength(3);
    expect(snapshot.groups.filter((group) => group.name.startsWith('项目 '))).toHaveLength(2);

    const byCode = new Map(snapshot.departments.map((department) => [department.code, department]));
    const depths = new Set(
      snapshot.departments.map((department) => departmentDepth(department.code, byCode)),
    );
    expect([...depths].sort()).toEqual([1, 2, 3]);
  });

  it('keeps every department, employee and group reference inside the fixture', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();
    const departmentCodes = new Set(snapshot.departments.map((department) => department.code));
    const unionIds = new Set(snapshot.employees.map((employee) => employee.unionId));

    for (const department of snapshot.departments) {
      if (department.parentCode) {
        expect(departmentCodes.has(department.parentCode)).toBe(true);
      }
    }
    for (const employee of snapshot.employees) {
      for (const membership of employee.departments) {
        expect(departmentCodes.has(membership.code)).toBe(true);
      }
    }
    for (const group of snapshot.groups) {
      for (const unionId of group.employeeUnionIds) {
        expect(unionIds.has(unionId)).toBe(true);
      }
      for (const code of group.departmentCodes) {
        expect(departmentCodes.has(code)).toBe(true);
      }
    }
  });

  it('rejects a fixture that references an unknown department', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();
    const broken = structuredClone(snapshot);
    const employee = broken.employees[0];
    if (!employee) {
      throw new Error('fixture has no employees');
    }
    employee.departments = [{ code: 'missing-department', isPrimary: true }];

    const path = await writeFixture(broken);
    tempPaths.push(path);

    await expect(new MockHrProvider(path).fetchSnapshot()).rejects.toThrow(/unknown department/i);
  });

  it('reports the records changed after a revision', async () => {
    const snapshot = await new MockHrProvider().fetchSnapshot();
    const employee = snapshot.employees[0];
    if (!employee) {
      throw new Error('fixture has no employees');
    }

    const withChanges = structuredClone(snapshot);
    withChanges.revision = 7;
    withChanges.changes = [
      {
        revision: 6,
        capturedAt: '2026-12-10T09:00:00.000Z',
        departments: [],
        employees: [{ ...employee, status: 'left' as const }],
        groups: [],
        removedEmployeeUnionIds: [],
      },
      {
        revision: 7,
        capturedAt: '2026-12-10T10:00:00.000Z',
        departments: [],
        employees: [],
        groups: [],
        removedEmployeeUnionIds: [employee.unionId],
      },
    ];

    const path = await writeFixture(withChanges);
    tempPaths.push(path);
    const provider = new MockHrProvider(path);

    const changes = await provider.fetchChanges(5);
    expect(changes.revision).toBe(7);
    expect(changes.employees.map((item) => item.unionId)).toEqual([employee.unionId]);
    expect(changes.removedEmployeeUnionIds).toEqual([employee.unionId]);

    const noChanges = await provider.fetchChanges(7);
    expect(noChanges.revision).toBe(7);
    expect(noChanges.employees).toHaveLength(0);
    expect(noChanges.removedEmployeeUnionIds).toHaveLength(0);
  });
});
