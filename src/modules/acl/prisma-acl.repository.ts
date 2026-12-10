import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type { AclEmployee, AclRepository } from './acl.repository';
import type { AccessDepartment, AccessGroup, DocumentAcl } from './acl.types';

interface DepartmentRow {
  id: string;
  path: string;
  name: string;
}

interface GroupRow {
  id: string;
  type: string;
  name: string;
  classification: number;
}

@Injectable()
export class PrismaAclRepository implements AclRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findEmployeeByUnionId(unionId: string): Promise<AclEmployee | null> {
    return this.prisma.employee.findUnique({
      where: { unionId },
      select: { id: true, unionId: true, name: true, status: true },
    }) as Promise<AclEmployee | null>;
  }

  async findEmployeeById(employeeId: string): Promise<AclEmployee | null> {
    return this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, unionId: true, name: true, status: true },
    }) as Promise<AclEmployee | null>;
  }

  async findDepartmentClosure(employeeId: string): Promise<AccessDepartment[]> {
    return this.prisma.$queryRaw<DepartmentRow[]>`
      WITH RECURSIVE dept_chain AS (
        SELECT d.id, d.path, d.name, d.parent_id
        FROM departments d
        JOIN employee_departments ed ON ed.dept_id = d.id
        WHERE ed.employee_id = ${employeeId}::uuid
        UNION
        SELECT parent.id, parent.path, parent.name, parent.parent_id
        FROM departments parent
        JOIN dept_chain child ON parent.id = child.parent_id
      )
      SELECT id, path, name
      FROM dept_chain
      ORDER BY path
    `;
  }

  async findDirectDepartments(employeeId: string): Promise<AccessDepartment[]> {
    return this.prisma.$queryRaw<DepartmentRow[]>`
      SELECT d.id, d.path, d.name
      FROM departments d
      JOIN employee_departments ed ON ed.dept_id = d.id
      WHERE ed.employee_id = ${employeeId}::uuid
      ORDER BY d.path
    `;
  }

  async findGroups(employeeId: string, departmentIds: string[]): Promise<AccessGroup[]> {
    const rows = await this.prisma.$queryRaw<GroupRow[]>`
      WITH RECURSIVE dept_chain AS (
        SELECT id FROM unnest(${departmentIds}::uuid[]) AS id
      ),
      direct_groups AS (
        SELECT g.id, g.type, g.name, g.classification
        FROM acl_groups g
        WHERE (g.type = 'user' AND g.ref_id = ${employeeId}::uuid)
           OR (g.type IN ('dept', 'dept_subtree') AND g.ref_id IN (SELECT id FROM dept_chain))
           OR (
             g.type = 'group'
             AND EXISTS (
               SELECT 1
               FROM acl_group_members m
               WHERE m.group_id = g.id
                 AND (
                   (m.subject_type = 'employee' AND m.subject_id = ${employeeId}::uuid)
                   OR (m.subject_type = 'dept' AND m.subject_id IN (SELECT id FROM dept_chain))
                 )
             )
           )
      ),
      group_closure AS (
        SELECT id, type, name, classification FROM direct_groups
        UNION
        SELECT parent.id, parent.type, parent.name, parent.classification
        FROM acl_groups parent
        JOIN acl_group_members m
          ON m.group_id = parent.id AND m.subject_type = 'group'
        JOIN group_closure child ON m.subject_id = child.id
      )
      SELECT id, type, name, classification
      FROM group_closure
      ORDER BY classification DESC, name
    `;

    return rows.map(toAccessGroup);
  }

  async findDocument(documentId: string): Promise<DocumentAcl | null> {
    return this.prisma.document.findUnique({
      where: { id: documentId },
      select: { id: true, kbId: true, title: true, classification: true, aclGroupIds: true },
    });
  }
}

function toAccessGroup(row: GroupRow): AccessGroup {
  return {
    id: row.id,
    type: row.type as AccessGroup['type'],
    name: row.name,
    classification: row.classification,
  };
}
