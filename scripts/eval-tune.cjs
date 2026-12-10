// Retrieval-side parameter comparison for T-032. Uses the same services as
// Q&A but without chat generation, so several configs run in minutes.
// Usage: pnpm eval:tune -- --kb <eval-kb-id>
const { readdirSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');

require('dotenv').config();

const DEFAULT_CASES = 'docs/evals/cases.jsonl';
const DEFAULT_CORPUS = 'docs/evals/fixtures/corpus';
const DOC_CODE_PATTERN = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{3})\b/;
const RETRY_ATTEMPTS = 4;
const RETRY_BASE_MS = 2_000;
const CASE_DELAY_MS = 250;

const CONFIGS = [
  {
    name: 'A baseline',
    candidateLimit: 50,
    vectorMinSimilarity: 0.15,
    keywordMinScore: 0.3,
    rerankMin: 0.2,
    relativeRerank: false,
    topN: 5,
    lambda: 0.7,
  },
  {
    name: 'B precision-3',
    candidateLimit: 50,
    vectorMinSimilarity: 0.2,
    keywordMinScore: 0.35,
    rerankMin: 0.35,
    relativeRerank: false,
    topN: 3,
    lambda: 0.7,
  },
  {
    name: 'C recall-5',
    candidateLimit: 50,
    vectorMinSimilarity: 0.1,
    keywordMinScore: 0.25,
    rerankMin: 0.1,
    relativeRerank: false,
    topN: 5,
    lambda: 0.5,
  },
  {
    name: 'D relative+3',
    candidateLimit: 50,
    vectorMinSimilarity: 0.15,
    keywordMinScore: 0.3,
    rerankMin: 0.2,
    relativeRerank: true,
    relativeFactor: 0.5,
    topN: 3,
    lambda: 0.7,
  },
  {
    name: 'E relative+3@0.4',
    candidateLimit: 50,
    vectorMinSimilarity: 0.15,
    keywordMinScore: 0.3,
    rerankMin: 0.2,
    relativeRerank: true,
    relativeFactor: 0.4,
    topN: 3,
    lambda: 0.7,
  },
  {
    name: 'F relative+4@0.5',
    candidateLimit: 50,
    vectorMinSimilarity: 0.15,
    keywordMinScore: 0.3,
    rerankMin: 0.2,
    relativeRerank: true,
    relativeFactor: 0.5,
    topN: 4,
    lambda: 0.7,
  },
];

function parseArgs(argv) {
  const args = { cases: DEFAULT_CASES, corpus: DEFAULT_CORPUS };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--' || !arg.startsWith('--')) {
      continue;
    }
    const name = arg.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`missing value for --${name}`);
    }
    args[name] = value;
    index += 1;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const kbId = args.kb ?? process.env.EVAL_KB_ID;
  if (!kbId) {
    throw new Error('pass --kb <eval-kb-id> or set EVAL_KB_ID');
  }

  process.env.QA_KB_ID = kbId;
  process.env.FEISHU_ENABLED = 'false';

  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/app.module');
  const { PrismaService } = require('../dist/infrastructure/db/prisma.service');
  const { RetrievalService } = require('../dist/modules/retrieval/retrieval.service');
  const { RerankService } = require('../dist/modules/retrieval/rerank.service');
  const { MmrService } = require('../dist/modules/retrieval/mmr.service');
  const { ContextService } = require('../dist/modules/retrieval/context.service');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    const prisma = app.get(PrismaService);
    const retrieval = app.get(RetrievalService);
    const rerank = app.get(RerankService);
    const mmr = app.get(MmrService);
    const context = app.get(ContextService);

    const documents = await prisma.document.findMany({
      where: { kbId, status: 'completed' },
      select: { id: true, title: true },
    });
    const codeByDocumentId = new Map();
    for (const document of documents) {
      const match = DOC_CODE_PATTERN.exec(document.title);
      if (match) {
        codeByDocumentId.set(document.id, match[1]);
      }
    }

    // Tuning evaluates the whole KB, so the scope is the union of every
    // document ACL and the highest classification in that KB. Production
    // paths never build a scope this way.
    const [scopeRow] = await prisma.$queryRaw`
      SELECT array_agg(DISTINCT g) AS groups, max(e.classification) AS clearance
      FROM embeddings e, unnest(e.acl_group_ids) g
      WHERE e.kb_id = ${kbId}::uuid
    `;
    const evalScope = {
      aclGroupIds: (scopeRow?.groups ?? []).map(String),
      maxClassification: Number(scopeRow?.clearance ?? 2),
    };

    const cases = readFileSync(resolve(args.cases), 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line))
      .filter((item) => (item.expected_doc_ids ?? []).length > 0);

    const perConfig = [];
    const contextStats = { withParent: [], withoutParent: [] };

    for (const config of CONFIGS) {
      console.log(`config ${config.name}`);
      const caseResults = [];

      for (const item of cases) {
        const codes = await runWithRetry(async () => {
          const fused = await retrieval.hybridSearch(item.question, kbId, 10, evalScope, {
            candidateLimit: config.candidateLimit,
            vectorMinSimilarity: config.vectorMinSimilarity,
            keywordMinScore: config.keywordMinScore,
          });
          const reranked = await rerank.rerank(item.question, fused, {
            topN: 10,
            minScore: config.relativeRerank ? 0 : config.rerankMin,
            retryDelayMs: 1_000,
          });
          const filtered = config.relativeRerank
            ? filterRelative(reranked, config.rerankMin, config.relativeFactor ?? 0.5)
            : reranked;
          const selected = await mmr.select(filtered, {
            topN: config.topN,
            lambda: config.lambda,
          });

          if (config.name === 'A baseline') {
            const withParent = await context.expand(selected, evalScope);
            const withoutParent = await context.expand(selected, evalScope, {
              parentLookup: false,
            });
            contextStats.withParent.push(
              withParent.reduce((total, source) => total + source.content.length, 0),
            );
            contextStats.withoutParent.push(
              withoutParent.reduce((total, source) => total + source.content.length, 0),
            );
          }

          const codes = [];
          const seen = new Set();
          for (const candidate of selected) {
            const code = codeByDocumentId.get(candidate.documentId);
            if (code && !seen.has(code)) {
              seen.add(code);
              codes.push(code);
            }
          }
          return codes;
        });

        const expected = item.expected_doc_ids;
        const top3 = codes.slice(0, 3);
        const matched = expected.filter((code) => top3.includes(code)).length;
        const rank = codes.findIndex((code) => expected.includes(code)) + 1;

        caseResults.push({
          id: item.id,
          topDocs: codes,
          expected,
          recallAt3: matched / expected.length,
          reciprocalRank: rank > 0 ? 1 / rank : 0,
          docPrecision:
            codes.length > 0
              ? expected.filter((code) => codes.includes(code)).length / codes.length
              : 0,
        });
        await delay(CASE_DELAY_MS);
      }

      perConfig.push({
        name: config.name,
        config: {
          vectorMinSimilarity: config.vectorMinSimilarity,
          keywordMinScore: config.keywordMinScore,
          rerankMin: config.rerankMin,
          relativeRerank: config.relativeRerank,
          relativeFactor: config.relativeFactor ?? 0.5,
          topN: config.topN,
          lambda: config.lambda,
        },
        recallAt3: mean(caseResults.map((item) => item.recallAt3)),
        mrr: mean(caseResults.map((item) => item.reciprocalRank)),
        docPrecision: mean(caseResults.map((item) => item.docPrecision)),
        avgSelected: mean(caseResults.map((item) => item.topDocs.length)),
        cases: caseResults,
      });
    }

    const chunkSizes = compareChunkSizes(args.corpus);
    const contextSummary = {
      withParentAvgChars: mean(contextStats.withParent),
      withoutParentAvgChars: mean(contextStats.withoutParent),
    };

    const output = {
      generatedAt: new Date().toISOString(),
      kbId,
      cases: cases.length,
      configs: perConfig,
      contextSummary,
      chunkSizes,
    };

    console.table(
      perConfig.map((entry) => ({
        config: entry.name,
        recallAt3: entry.recallAt3?.toFixed(4),
        mrr: entry.mrr?.toFixed(4),
        docPrecision: entry.docPrecision?.toFixed(4),
        avgSelected: entry.avgSelected?.toFixed(2),
      })),
    );
    console.log(
      `context chars: withParent=${contextSummary.withParentAvgChars?.toFixed(0)} ` +
        `withoutParent=${contextSummary.withoutParentAvgChars?.toFixed(0)}`,
    );
    console.log(JSON.stringify(chunkSizes));

    const outputPath = resolve(args.out ?? 'docs/evals/runs/2026-12-10-tuning.json');
    require('node:fs').writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
    console.log(`run written to ${outputPath}`);
  } finally {
    await app.close();
  }
}

function filterRelative(reranked, floor, factor) {
  if (reranked.length === 0) {
    return reranked;
  }
  const top = reranked[0].rerankScore ?? 0;
  const threshold = Math.max(floor, top * factor);
  const kept = reranked.filter((candidate) => (candidate.rerankScore ?? 0) >= threshold);
  return kept.length > 0 ? kept : reranked.slice(0, 1);
}

async function runWithRetry(task) {
  let lastError;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (!/(429|500|502|503|504|timeout|ECONNRESET|fetch failed)/.test(String(error))) {
        throw error;
      }
      await delay(RETRY_BASE_MS * attempt);
    }
  }
  throw lastError;
}

function compareChunkSizes(corpusDir) {
  const {
    chunkMarkdownParentChild,
  } = require('../dist/modules/ingest/chunker/parent-child-chunker');
  const files = readdirSync(resolve(corpusDir)).filter(
    (name) => name.endsWith('.md') && name !== 'README.md',
  );
  const results = [];

  for (const options of [
    { name: 'parent-child 4096/384/76', childSize: 384, childOverlap: 76 },
    { name: 'parent-child 4096/512/80', childSize: 512, childOverlap: 80 },
  ]) {
    let parents = 0;
    let children = 0;
    let childChars = 0;
    let parentChars = 0;

    for (const file of files) {
      const markdown = readFileSync(resolve(corpusDir, file), 'utf8');
      for (const parent of chunkMarkdownParentChild(markdown, options)) {
        parents += 1;
        parentChars += parent.content.length;
        for (const child of parent.children) {
          children += 1;
          childChars += child.content.length;
        }
      }
    }

    results.push({
      name: options.name,
      parents,
      children,
      avgParentChars: parents > 0 ? Math.round(parentChars / parents) : 0,
      avgChildChars: children > 0 ? Math.round(childChars / children) : 0,
    });
  }

  return results;
}

function mean(values) {
  const numbers = values.filter((value) => typeof value === 'number');
  return numbers.length === 0
    ? null
    : numbers.reduce((total, value) => total + value, 0) / numbers.length;
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
