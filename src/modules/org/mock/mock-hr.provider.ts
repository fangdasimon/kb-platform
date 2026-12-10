import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { HrChangeSet, HrProvider, HrSnapshot } from '../hr-provider.port';

export const DEFAULT_MOCK_HR_FIXTURE = join(__dirname, 'fixtures', 'org-fixture.json');

const classificationSchema = z.number().int().min(0).max(2);

const departmentSchema = z.object({
  code: z.string().min(1),
  parentCode: z.string().min(1).nullable(),
  name: z.string().min(1),
  classification: classificationSchema,
});

const employeeDepartmentSchema = z.object({
  code: z.string().min(1),
  isPrimary: z.boolean(),
});

const employeeSchema = z.object({
  unionId: z.string().min(1),
  employeeNo: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email().nullable(),
  title: z.string().min(1).nullable(),
  status: z.enum(['active', 'left']),
  departments: z.array(employeeDepartmentSchema),
});

const groupSchema = z.object({
  name: z.string().min(1),
  classification: classificationSchema,
  employeeUnionIds: z.array(z.string().min(1)),
  departmentCodes: z.array(z.string().min(1)),
});

const changeSchema = z.object({
  revision: z.number().int().min(1),
  capturedAt: z.string().min(1),
  departments: z.array(departmentSchema),
  employees: z.array(employeeSchema),
  groups: z.array(groupSchema),
  removedEmployeeUnionIds: z.array(z.string().min(1)),
});

const fixtureSchema = z.object({
  source: z.string().min(1),
  revision: z.number().int().min(1),
  capturedAt: z.string().min(1),
  departments: z.array(departmentSchema).min(1),
  employees: z.array(employeeSchema).min(1),
  groups: z.array(groupSchema),
  changes: z.array(changeSchema),
});

type Fixture = z.infer<typeof fixtureSchema>;

/**
 * File-backed HR stand-in. The fixture is validated on every read so a broken
 * fixture fails the sync instead of partially corrupting the org tables.
 */
@Injectable()
export class MockHrProvider implements HrProvider {
  constructor(private readonly fixturePath: string = DEFAULT_MOCK_HR_FIXTURE) {}

  async fetchSnapshot(): Promise<HrSnapshot> {
    return this.load();
  }

  async fetchChanges(sinceRevision: number): Promise<HrChangeSet> {
    const snapshot = await this.load();
    const changes = snapshot.changes
      .filter((change) => change.revision > sinceRevision)
      .sort((left, right) => left.revision - right.revision);

    return {
      source: snapshot.source,
      revision: snapshot.revision,
      capturedAt: snapshot.capturedAt,
      departments: changes.flatMap((change) => change.departments),
      employees: changes.flatMap((change) => change.employees),
      groups: changes.flatMap((change) => change.groups),
      removedEmployeeUnionIds: [
        ...new Set(changes.flatMap((change) => change.removedEmployeeUnionIds)),
      ],
    };
  }

  private async load(): Promise<HrSnapshot> {
    let raw: string;
    try {
      raw = await readFile(this.fixturePath, 'utf8');
    } catch (error) {
      throw new Error(`cannot read HR fixture ${this.fixturePath}: ${errorMessage(error)}`, {
        cause: error,
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error(`HR fixture is not valid JSON: ${errorMessage(error)}`, { cause: error });
    }

    const result = fixtureSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error(`invalid HR fixture: ${result.error.issues[0]?.message ?? 'schema error'}`);
    }

    this.assertReferences(result.data);
    return result.data;
  }

  private assertReferences(fixture: Fixture): void {
    const departmentCodes = new Set<string>();
    for (const department of fixture.departments) {
      if (departmentCodes.has(department.code)) {
        throw new Error(`duplicate department code: ${department.code}`);
      }
      departmentCodes.add(department.code);
    }

    for (const department of fixture.departments) {
      if (department.parentCode && !departmentCodes.has(department.parentCode)) {
        throw new Error(`unknown department reference: ${department.parentCode}`);
      }
    }

    const unionIds = new Set<string>();
    const employeeNumbers = new Set<string>();
    for (const employee of fixture.employees) {
      if (unionIds.has(employee.unionId)) {
        throw new Error(`duplicate employee union id: ${employee.unionId}`);
      }
      if (employeeNumbers.has(employee.employeeNo)) {
        throw new Error(`duplicate employee number: ${employee.employeeNo}`);
      }
      unionIds.add(employee.unionId);
      employeeNumbers.add(employee.employeeNo);

      for (const membership of employee.departments) {
        if (!departmentCodes.has(membership.code)) {
          throw new Error(`unknown department reference: ${membership.code}`);
        }
      }
      if (
        employee.status === 'active' &&
        !employee.departments.some((membership) => membership.isPrimary)
      ) {
        throw new Error(`active employee ${employee.unionId} has no primary department`);
      }
    }

    const groupNames = new Set<string>();
    for (const group of fixture.groups) {
      if (groupNames.has(group.name)) {
        throw new Error(`duplicate group name: ${group.name}`);
      }
      groupNames.add(group.name);
      for (const unionId of group.employeeUnionIds) {
        if (!unionIds.has(unionId)) {
          throw new Error(`unknown employee reference: ${unionId}`);
        }
      }
      for (const code of group.departmentCodes) {
        if (!departmentCodes.has(code)) {
          throw new Error(`unknown department reference: ${code}`);
        }
      }
    }

    let previousRevision = 0;
    for (const change of fixture.changes) {
      if (change.revision <= previousRevision) {
        throw new Error('HR fixture changes must be ordered by increasing revision');
      }
      if (change.revision > fixture.revision) {
        throw new Error(`change revision ${change.revision} is newer than the fixture`);
      }
      previousRevision = change.revision;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
