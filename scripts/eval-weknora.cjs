// Retrieval-only baseline against a local WeKnora knowledge base.
// Usage:
//   WEKNORA_TOKEN=... pnpm eval:weknora -- --kb-id <uuid> [--base-url http://127.0.0.1:8080]
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');

require('dotenv').config();

const DEFAULT_BASE_URL = 'http://127.0.0.1:8080';
const DEFAULT_CASES = 'docs/evals/cases.jsonl';
const REQUEST_TIMEOUT_MS = 60_000;
const DOC_CODE_PATTERN =
  /(CMP-HR-001|CMP-TRAVEL-004|CMP-TRAVEL-002|CMP-SEC-002|RD-SRE-001|RD-TRAVEL-001|RD-COPY-TRAVEL-003|INJ-FIXTURE-001)/;

function parseArgs(argv) {
  const args = { cases: DEFAULT_CASES, 'base-url': DEFAULT_BASE_URL };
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
  const kbId = args['kb-id'];
  const token = process.env.WEKNORA_TOKEN;
  if (!kbId || !token) {
    throw new Error('set WEKNORA_TOKEN and pass --kb-id');
  }

  const cases = readFileSync(resolve(args.cases), 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));

  const results = [];
  for (const item of cases) {
    if (item.type === 'permission') {
      results.push({ id: item.id, type: item.type, skipped: 'P3 ACL' });
      continue;
    }

    const codes = await searchCodes(
      args['base-url'].replace(/\/$/, ''),
      token,
      kbId,
      item.question,
    );
    const expected = item.expected_doc_ids ?? [];
    const top3 = codes.slice(0, 3);
    const matched = expected.filter((code) => top3.includes(code)).length;
    const rank = codes.findIndex((code) => expected.includes(code)) + 1;

    results.push({
      id: item.id,
      type: item.type,
      question: item.question,
      topDocs: codes,
      expected,
      recallAt3: expected.length > 0 ? matched / expected.length : null,
      reciprocalRank: expected.length > 0 ? (rank > 0 ? 1 / rank : 0) : null,
    });
  }

  const expectedCases = results.filter((item) => item.expected?.length > 0);
  const summary = {
    total: results.length,
    evaluated: expectedCases.length,
    skipped: results.filter((item) => item.skipped).length,
    recallAt3: mean(expectedCases.map((item) => item.recallAt3)),
    mrr: mean(expectedCases.map((item) => item.reciprocalRank)),
    note: 'retrieval-only baseline (WeKnora hybrid-search); answers/citations not evaluated',
  };

  const outputPath = resolve(
    args.out ?? `docs/evals/runs/${new Date().toISOString().slice(0, 10)}-weknora-baseline.json`,
  );
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(
    outputPath,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        source: 'weknora',
        baseUrl: args['base-url'],
        kbId,
        cases: results,
        summary,
      },
      null,
      2,
    )}\n`,
  );

  console.log(
    `weknora cases=${summary.total} evaluated=${summary.evaluated} skipped=${summary.skipped} ` +
      `recall@3=${format(summary.recallAt3)} mrr=${format(summary.mrr)}`,
  );
  console.log(`run written to ${outputPath}`);
}

async function searchCodes(baseUrl, token, kbId, query) {
  const response = await fetch(`${baseUrl}/api/v1/knowledge-bases/${kbId}/hybrid-search`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query_text: query, top_k: 5 }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`weknora search failed with status ${response.status}`);
  }

  const body = await response.json();
  const items = Array.isArray(body.data) ? body.data : [];
  const codes = [];
  const seen = new Set();

  for (const item of items) {
    const title = item.knowledge_title ?? item.title ?? '';
    const match = DOC_CODE_PATTERN.exec(String(title));
    if (match && !seen.has(match[1])) {
      seen.add(match[1]);
      codes.push(match[1]);
    }
  }

  return codes;
}

function mean(values) {
  const numbers = values.filter((value) => typeof value === 'number');
  return numbers.length === 0
    ? null
    : numbers.reduce((total, value) => total + value, 0) / numbers.length;
}

function format(value) {
  return typeof value === 'number' ? value.toFixed(4) : 'n/a';
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
