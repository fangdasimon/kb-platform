#!/usr/bin/env node
// Read-only leak audit for a mixed-permission knowledge base pilot.
// Usage: pnpm acl:pilot:audit -- --kb <uuid> [--query <text>] [--union-id <id> ...]
//        [--skip-vector] [--no-deep] [--details] [--limit <n>] [--out <file>]
require('dotenv').config({ quiet: true });

const fs = require('node:fs/promises');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv) {
  const options = {
    query: '制度',
    unionIds: [],
    skipVector: false,
    deep: true,
    details: false,
    limit: 500,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      continue;
    }
    if (arg === '--kb') {
      options.kbId = argv[++index];
    } else if (arg === '--query') {
      options.query = argv[++index];
    } else if (arg === '--union-id') {
      options.unionIds.push(argv[++index]);
    } else if (arg === '--skip-vector') {
      options.skipVector = true;
    } else if (arg === '--no-deep') {
      options.deep = false;
    } else if (arg === '--details') {
      options.details = true;
    } else if (arg === '--limit') {
      options.limit = Number(argv[++index]);
    } else if (arg === '--out') {
      options.out = argv[++index];
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!options.kbId || !UUID_PATTERN.test(options.kbId)) {
    throw new Error('--kb must be a UUID');
  }
  if (typeof options.query !== 'string' || options.query.trim().length === 0) {
    throw new Error('--query must be a non-empty string');
  }
  if (options.unionIds.some((unionId) => typeof unionId !== 'string' || unionId.length === 0)) {
    throw new Error('--union-id must be a non-empty string');
  }
  if (!Number.isInteger(options.limit) || options.limit <= 0) {
    throw new Error('--limit must be a positive integer');
  }
  if (options.details && options.unionIds.length === 0) {
    throw new Error('--details requires at least one --union-id');
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { AppConfigModule } = require('../dist/config/app-config.module');
  const { PrismaModule } = require('../dist/infrastructure/db/prisma.module');
  const { EmbeddingModule } = require('../dist/infrastructure/model/embedding.module');
  const { PrismaService } = require('../dist/infrastructure/db/prisma.service');
  const { AclModule } = require('../dist/modules/acl/acl.module');
  const { AclService } = require('../dist/modules/acl/acl.service');
  const { RetrievalModule } = require('../dist/modules/retrieval/retrieval.module');
  const { RETRIEVAL_REPOSITORY } = require('../dist/modules/retrieval/retrieval.repository');
  const { RetrievalService } = require('../dist/modules/retrieval/retrieval.service');

  class AclPilotAuditModule {}
  Module({
    imports: [AppConfigModule, PrismaModule, EmbeddingModule, RetrievalModule, AclModule],
  })(AclPilotAuditModule);

  const app = await NestFactory.createApplicationContext(AclPilotAuditModule, {
    logger: ['error', 'warn'],
  });
  const startedAt = Date.now();

  try {
    const prisma = app.get(PrismaService);
    const acl = app.get(AclService);
    const retrieval = app.get(RetrievalService);
    const retrievalRepository = app.get(RETRIEVAL_REPOSITORY);

    const documents = await prisma.document.findMany({
      where: { kbId: options.kbId },
      select: { id: true, kbId: true, title: true, classification: true, aclGroupIds: true },
      orderBy: { title: 'asc' },
    });
    if (documents.length === 0) {
      throw new Error(`knowledge base has no documents: ${options.kbId}`);
    }
    const documentById = new Map(documents.map((document) => [document.id, document]));
    const chunkCounts = new Map(
      (
        await prisma.$queryRaw`
          SELECT doc_id AS "docId", count(*)::int AS "count"
          FROM chunks
          WHERE kb_id = ${options.kbId}::uuid
          GROUP BY doc_id
        `
      ).map((row) => [row.docId, row.count]),
    );

    let employees;
    let employeesTotal;
    if (options.unionIds.length > 0) {
      employees = await prisma.employee.findMany({
        where: { unionId: { in: options.unionIds } },
        select: { id: true, unionId: true, status: true },
        orderBy: { unionId: 'asc' },
      });
      if (employees.length !== new Set(options.unionIds).size) {
        throw new Error('one or more --union-id values were not found');
      }
      employeesTotal = employees.length;
    } else {
      employeesTotal = await prisma.employee.count({ where: { status: 'active' } });
      employees = await prisma.employee.findMany({
        where: { status: 'active' },
        select: { id: true, unionId: true, status: true },
        orderBy: { unionId: 'asc' },
        take: options.limit,
      });
    }
    const truncated = employees.length < employeesTotal;

    const modes = options.skipVector ? ['keyword'] : ['vector', 'keyword', 'hybrid'];
    const checks = { decision: 0, vector: 0, keyword: 0, hybrid: 0, parent: 0 };
    const leaks = [];
    const warnings = [];
    const errors = [];
    const details = [];
    const leakKeys = new Set();

    if (truncated) {
      errors.push({
        type: 'employee_limit_reached',
        employeesTotal,
        audited: employees.length,
      });
    }

    const recordLeak = (leak) => {
      const key = `${leak.employeeId}|${leak.documentId}|${leak.mode}`;
      if (!leakKeys.has(key)) {
        leakKeys.add(key);
        leaks.push(leak);
      }
    };

    const auditRows = (mode, rows, access) => {
      checks[mode] += rows.length;
      for (const row of rows) {
        const document = documentById.get(row.documentId);
        if (!document) {
          // A result outside this KB is either a stale index or a cross-KB
          // leak; fail closed instead of skipping the authorization check.
          errors.push({
            type: 'unknown_result_document',
            mode,
            employeeId: access.employeeId,
            documentId: row.documentId,
          });
          continue;
        }
        if (!acl.canReadDocument(access, document).allowed) {
          recordLeak({
            type: 'leak',
            mode,
            employeeId: access.employeeId,
            documentId: document.id,
            title: document.title,
          });
        }
      }
    };

    for (const employee of employees) {
      if (employee.status !== 'active') {
        warnings.push({ type: 'employee_inactive', employeeId: employee.id });
        continue;
      }
      const access = await acl.getUserAccessByUnionId(employee.unionId);
      if (!access) {
        errors.push({ type: 'employee_not_found', employeeId: employee.id });
        continue;
      }
      const scope = acl.toRetrievalScope(access);
      const visible = [];

      for (const document of documents) {
        const allowed = acl.canReadDocument(access, document).allowed;
        checks.decision += 1;
        if (allowed) {
          visible.push({ documentId: document.id, title: document.title });
        }
        if (!options.deep || (chunkCounts.get(document.id) ?? 0) === 0) {
          continue;
        }

        const parents = await retrievalRepository.findDocumentChunks([document.id], scope);
        checks.parent += 1;
        if (allowed && parents.length === 0) {
          warnings.push({
            type: 'visible_document_without_chunks',
            employeeId: employee.id,
            documentId: document.id,
            title: document.title,
          });
        }
        if (!allowed && parents.length > 0) {
          recordLeak({
            type: 'leak',
            mode: 'parent',
            employeeId: employee.id,
            documentId: document.id,
            title: document.title,
          });
        }
      }

      try {
        const keyword = await retrieval.searchKeyword(options.query, options.kbId, 50, scope, 0);
        auditRows('keyword', keyword, access);

        if (!options.skipVector) {
          const vector = await retrieval.search(options.query, options.kbId, 50, scope);
          auditRows('vector', vector, access);

          const hybrid = await retrieval.hybridSearch(options.query, options.kbId, 50, scope, {
            keywordMinScore: 0,
          });
          auditRows('hybrid', hybrid, access);
        }
      } catch (error) {
        errors.push({
          type: 'retrieval_error',
          employeeId: employee.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }

      if (options.details) {
        details.push({ employeeId: employee.id, visible });
      }
    }

    const report = {
      generatedAt: new Date().toISOString(),
      kbId: options.kbId,
      query: options.query,
      modes,
      documents: documents.length,
      employees: employees.length,
      employeesTotal,
      truncated,
      checks,
      leaks,
      warnings,
      errors,
      ...(options.details ? { details } : {}),
      durationMs: Date.now() - startedAt,
    };

    if (options.out) {
      await fs.writeFile(options.out, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    }
    console.log(
      JSON.stringify(
        {
          generatedAt: report.generatedAt,
          kbId: report.kbId,
          query: report.query,
          modes: report.modes,
          documents: report.documents,
          employees: report.employees,
          employeesTotal: report.employeesTotal,
          truncated: report.truncated,
          checks: report.checks,
          leaks: report.leaks.length,
          warnings: report.warnings.length,
          errors: report.errors.length,
          durationMs: report.durationMs,
          ...(options.details ? { details: report.details } : {}),
          ...(options.out ? { out: options.out } : {}),
        },
        null,
        2,
      ),
    );
    if (leaks.length > 0 || errors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(
    `acl pilot audit failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
