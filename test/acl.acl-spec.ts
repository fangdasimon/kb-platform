import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { EmbeddingModule } from '../src/infrastructure/model/embedding.module';
import { EMBEDDING_PROVIDER } from '../src/infrastructure/model/embedding-provider.port';
import { AclModule } from '../src/modules/acl/acl.module';
import { AclService } from '../src/modules/acl/acl.service';
import { RetrievalModule } from '../src/modules/retrieval/retrieval.module';
import { RetrievalService } from '../src/modules/retrieval/retrieval.service';

const SOURCE = 'acl-test';
const KB_ID = '00000000-0000-4000-8000-00000000ac01';
const ROOT_DEPT = '00000000-0000-4000-8000-00000000ac10';
const HR_DEPT = '00000000-0000-4000-8000-00000000ac11';
const RD_DEPT = '00000000-0000-4000-8000-00000000ac12';
const ZHANG = '00000000-0000-4000-8000-00000000ac21';
const LI = '00000000-0000-4000-8000-00000000ac22';
const WANG = '00000000-0000-4000-8000-00000000ac23';
const BOSS = '00000000-0000-4000-8000-00000000ac24';
const LEAVER = '00000000-0000-4000-8000-00000000ac25';

const HR_GROUP = '00000000-0000-4000-8000-00000000ac31';
const HR_SUBTREE_GROUP = '00000000-0000-4000-8000-00000000ac32';
const RD_GROUP = '00000000-0000-4000-8000-00000000ac33';
const RD_SUBTREE_GROUP = '00000000-0000-4000-8000-00000000ac34';
const HRBP_GROUP = '00000000-0000-4000-8000-00000000ac35';
const BOSS_GROUP = '00000000-0000-4000-8000-00000000ac36';

const SALARY_DOC = '00000000-0000-4000-8000-00000000ac41';
const HR_DOC = '00000000-0000-4000-8000-00000000ac42';
const RD_DOC = '00000000-0000-4000-8000-00000000ac43';
const RD_CONF_DOC = '00000000-0000-4000-8000-00000000ac44';

function fixedEmbedding(): number[] {
  const vector = new Array<number>(1024).fill(0);
  vector[0] = 1;
  return vector;
}

describe('ACL decisions and retrieval pushdown', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let acl: AclService;
  let retrieval: RetrievalService;

  async function cleanup(): Promise<void> {
    await prisma.document.deleteMany({ where: { kbId: KB_ID } });
    await prisma.knowledgeBase.deleteMany({ where: { id: KB_ID } });
    await prisma.aclGroupMember.deleteMany({
      where: {
        groupId: {
          in: [HR_GROUP, HR_SUBTREE_GROUP, RD_GROUP, RD_SUBTREE_GROUP, HRBP_GROUP, BOSS_GROUP],
        },
      },
    });
    await prisma.aclGroup.deleteMany({
      where: {
        id: {
          in: [HR_GROUP, HR_SUBTREE_GROUP, RD_GROUP, RD_SUBTREE_GROUP, HRBP_GROUP, BOSS_GROUP],
        },
      },
    });
    await prisma.employeeDepartment.deleteMany({
      where: { employeeId: { in: [ZHANG, LI, WANG, BOSS, LEAVER] } },
    });
    await prisma.employee.deleteMany({ where: { id: { in: [ZHANG, LI, WANG, BOSS, LEAVER] } } });
    for (const id of [HR_DEPT, RD_DEPT]) {
      await prisma.department.updateMany({ where: { id }, data: { parentId: null } });
    }
    await prisma.department.deleteMany({ where: { id: { in: [HR_DEPT, RD_DEPT] } } });
    await prisma.department.deleteMany({ where: { id: ROOT_DEPT } });
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, EmbeddingModule, RetrievalModule, AclModule],
    })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({
        embed: () => Promise.resolve(fixedEmbedding()),
        embedBatch: (texts: string[]) => Promise.resolve(texts.map(() => fixedEmbedding())),
      })
      .compile();

    prisma = moduleRef.get(PrismaService);
    acl = moduleRef.get(AclService);
    retrieval = moduleRef.get(RetrievalService);

    await cleanup();

    await prisma.department.createMany({
      data: [
        {
          id: ROOT_DEPT,
          parentId: null,
          path: '/acl-root',
          name: 'ACL Root',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: HR_DEPT,
          parentId: ROOT_DEPT,
          path: '/acl-root/hr',
          name: '人力资源部',
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: RD_DEPT,
          parentId: ROOT_DEPT,
          path: '/acl-root/rd',
          name: '研发部',
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employee.createMany({
      data: [
        {
          id: ZHANG,
          unionId: 'acl-zhang',
          name: '张三',
          status: 'active',
          employeeNo: 'ACL-001',
          email: 'zhang@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: LI,
          unionId: 'acl-li',
          name: '李四',
          status: 'active',
          employeeNo: 'ACL-002',
          email: 'li@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: WANG,
          unionId: 'acl-wang',
          name: '王五',
          status: 'active',
          employeeNo: 'ACL-003',
          email: 'wang@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: BOSS,
          unionId: 'acl-boss',
          name: '赵总',
          status: 'active',
          employeeNo: 'ACL-004',
          email: 'boss@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
        {
          id: LEAVER,
          unionId: 'acl-leaver',
          name: '离职员工',
          status: 'left',
          employeeNo: 'ACL-005',
          email: 'left@example.com',
          title: null,
          source: SOURCE,
          syncedAt: new Date(),
        },
      ],
    });
    await prisma.employeeDepartment.createMany({
      data: [
        { employeeId: ZHANG, deptId: HR_DEPT, isPrimary: true },
        { employeeId: LI, deptId: HR_DEPT, isPrimary: true },
        { employeeId: WANG, deptId: RD_DEPT, isPrimary: true },
        { employeeId: BOSS, deptId: RD_DEPT, isPrimary: true },
      ],
    });
    await prisma.aclGroup.createMany({
      data: [
        { id: HR_GROUP, type: 'dept', refId: HR_DEPT, name: '人力资源部', classification: 1 },
        {
          id: HR_SUBTREE_GROUP,
          type: 'dept_subtree',
          refId: HR_DEPT,
          name: '人力资源部（含子部门）',
          classification: 1,
        },
        { id: RD_GROUP, type: 'dept', refId: RD_DEPT, name: '研发部', classification: 1 },
        {
          id: RD_SUBTREE_GROUP,
          type: 'dept_subtree',
          refId: RD_DEPT,
          name: '研发部（含子部门）',
          classification: 1,
        },
        { id: HRBP_GROUP, type: 'group', refId: null, name: 'ACL HRBP 组', classification: 2 },
        { id: BOSS_GROUP, type: 'group', refId: null, name: 'ACL 管理层', classification: 2 },
      ],
    });
    await prisma.aclGroupMember.createMany({
      data: [
        { groupId: HRBP_GROUP, subjectType: 'employee', subjectId: ZHANG },
        { groupId: BOSS_GROUP, subjectType: 'employee', subjectId: BOSS },
      ],
    });
    await prisma.knowledgeBase.create({
      data: {
        id: KB_ID,
        name: 'ACL 测试库',
        ownerDeptId: ROOT_DEPT,
        defaultPermission: 'read',
        classification: 2,
        createdBy: ZHANG,
      },
    });

    const documents = [
      { id: SALARY_DOC, title: '薪酬带宽', classification: 2, aclGroupIds: [HR_GROUP] },
      { id: HR_DOC, title: '休假管理办法', classification: 1, aclGroupIds: [HR_SUBTREE_GROUP] },
      { id: RD_DOC, title: '研发值班规范', classification: 1, aclGroupIds: [RD_SUBTREE_GROUP] },
      {
        id: RD_CONF_DOC,
        title: '研发机密规定',
        classification: 2,
        aclGroupIds: [RD_SUBTREE_GROUP],
      },
    ];
    for (const document of documents) {
      await prisma.document.create({
        data: {
          id: document.id,
          kbId: KB_ID,
          title: document.title,
          sourceUri: `acl-test/${document.id}`,
          classification: document.classification,
          aclGroupIds: document.aclGroupIds,
          derivedFrom: [],
          status: 'completed',
        },
      });
      const chunkId = randomUUID();
      await prisma.chunk.create({
        data: {
          id: chunkId,
          docId: document.id,
          kbId: KB_ID,
          chunkIndex: 0,
          content: `年假规定：${document.title}`,
          aclGroupIds: document.aclGroupIds,
          classification: document.classification,
        },
      });
      await retrieval.indexChunk({
        chunkId,
        kbId: KB_ID,
        content: `年假规定：${document.title}`,
        aclGroupIds: document.aclGroupIds,
        classification: document.classification,
      });
    }
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('expands groups and clearance for the SPEC 3.3 example', async () => {
    const zhang = await acl.getUserAccessByUnionId('acl-zhang');
    const li = await acl.getUserAccessByUnionId('acl-li');
    const wang = await acl.getUserAccessByUnionId('acl-wang');
    const leaver = await acl.getUserAccessByUnionId('acl-leaver');

    expect(zhang?.status).toBe('active');
    expect(zhang?.clearance).toBe(2);
    expect(zhang?.groups.map((group) => group.id)).toEqual(
      expect.arrayContaining([HR_GROUP, HR_SUBTREE_GROUP, HRBP_GROUP]),
    );
    expect(li?.clearance).toBe(1);
    expect(li?.groups.map((group) => group.id)).toEqual(
      expect.arrayContaining([HR_GROUP, HR_SUBTREE_GROUP]),
    );
    expect(wang?.clearance).toBe(1);
    expect(wang?.groups.map((group) => group.id)).toContain(RD_SUBTREE_GROUP);
    expect(leaver?.status).toBe('left');
    expect(leaver?.groups).toEqual([]);
    expect(leaver?.clearance).toBe(0);
  });

  it('denies by group mismatch and classification exactly as SPEC 3.3', async () => {
    const salary = await prisma.document.findUniqueOrThrow({ where: { id: SALARY_DOC } });
    const zhang = await acl.getUserAccessByUnionId('acl-zhang');
    const li = await acl.getUserAccessByUnionId('acl-li');
    const wang = await acl.getUserAccessByUnionId('acl-wang');

    expect(acl.canReadDocument(zhang!, salary).allowed).toBe(true);

    const liDecision = acl.canReadDocument(li!, salary);
    expect(liDecision.allowed).toBe(false);
    expect(liDecision.reasons.map((reason) => reason.code)).toContain('CLASSIFICATION_TOO_LOW');

    const wangDecision = acl.canReadDocument(wang!, salary);
    expect(wangDecision.allowed).toBe(false);
    expect(wangDecision.reasons.map((reason) => reason.code)).toContain('ACL_GROUP_MISMATCH');
  });

  it('filters vector, keyword and hybrid recall inside the same knowledge base', async () => {
    const zhang = await acl.getUserAccessByUnionId('acl-zhang');
    const li = await acl.getUserAccessByUnionId('acl-li');
    const wang = await acl.getUserAccessByUnionId('acl-wang');
    const boss = await acl.getUserAccessByUnionId('acl-boss');

    const zhangScope = acl.toRetrievalScope(zhang!);
    const liScope = acl.toRetrievalScope(li!);
    const wangScope = acl.toRetrievalScope(wang!);
    const bossScope = acl.toRetrievalScope(boss!);

    const zhangVector = await retrieval.search('年假', KB_ID, 10, zhangScope);
    const zhangDocIds = new Set(zhangVector.map((row) => row.documentId));
    expect(zhangDocIds).toEqual(new Set([SALARY_DOC, HR_DOC]));

    const liVector = await retrieval.search('年假', KB_ID, 10, liScope);
    const liDocIds = new Set(liVector.map((row) => row.documentId));
    expect(liDocIds).toEqual(new Set([HR_DOC]));

    const wangVector = await retrieval.search('年假', KB_ID, 10, wangScope);
    const wangDocIds = new Set(wangVector.map((row) => row.documentId));
    expect(wangDocIds).toEqual(new Set([RD_DOC]));

    const bossVector = await retrieval.search('年假', KB_ID, 10, bossScope);
    const bossDocIds = new Set(bossVector.map((row) => row.documentId));
    expect(bossDocIds).toEqual(new Set([RD_DOC, RD_CONF_DOC]));

    const zhangKeyword = await retrieval.searchKeyword('年假', KB_ID, 10, zhangScope, 0);
    expect(new Set(zhangKeyword.map((row) => row.documentId))).toEqual(
      new Set([SALARY_DOC, HR_DOC]),
    );

    const wangHybrid = await retrieval.hybridSearch('年假', KB_ID, 10, wangScope, {
      keywordMinScore: 0,
    });
    expect(new Set(wangHybrid.map((row) => row.documentId))).toEqual(new Set([RD_DOC]));
  });
});
