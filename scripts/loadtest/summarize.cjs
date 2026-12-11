#!/usr/bin/env node
// Summarizes k6 load-test request ids from API JSON logs.
// Usage: docker compose logs api | node scripts/loadtest/summarize.cjs
//        node scripts/loadtest/summarize.cjs --file /tmp/api.log
const { readFileSync } = require('node:fs');

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      continue;
    }
    if (!arg.startsWith('--')) {
      continue;
    }
    const name = arg.slice(2);
    const value = argv[index + 1];
    if (value === undefined) {
      throw new Error(`missing value for --${name}`);
    }
    args[name] = value;
    index += 1;
  }
  return args;
}

function readInput() {
  const args = parseArgs(process.argv.slice(2));
  if (args.file) {
    return readFileSync(args.file, 'utf8');
  }
  return readFileSync(0, 'utf8');
}

function percentile(sorted, p) {
  if (sorted.length === 0) {
    return null;
  }
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) {
    return sorted[lower];
  }
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function stats(values) {
  const numbers = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (numbers.length === 0) {
    return { count: 0 };
  }
  const sorted = [...numbers].sort((left, right) => left - right);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    count: sorted.length,
    avg: Math.round((sum / sorted.length) * 10) / 10,
    min: sorted[0],
    p50: Math.round(percentile(sorted, 0.5) * 10) / 10,
    p95: Math.round(percentile(sorted, 0.95) * 10) / 10,
    p99: Math.round(percentile(sorted, 0.99) * 10) / 10,
    max: sorted[sorted.length - 1],
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const prefix = args.prefix ?? 'k6';
  const lines = readInput().split('\n');
  const completed = [];
  const failures = [];
  const outcomes = {};

  for (const line of lines) {
    const trimmed = line.trim();
    const jsonStart = trimmed.indexOf('{');
    if (jsonStart === -1) {
      continue;
    }
    let entry;
    try {
      entry = JSON.parse(trimmed.slice(jsonStart));
    } catch {
      continue;
    }
    const requestId = typeof entry.requestId === 'string' ? entry.requestId : '';
    if (!requestId.startsWith(`${prefix}-`)) {
      continue;
    }
    if (entry.event === 'qa_answer_completed') {
      completed.push(entry);
      const outcome = typeof entry.outcome === 'string' ? entry.outcome : 'unknown';
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    } else if (entry.event === 'http_request_failed' || entry.event === 'qa_stream_failed') {
      failures.push(entry);
    }
  }

  const summary = {
    requests: new Set(completed.map((entry) => entry.requestId)).size,
    failures: failures.length,
    failureCodes: failures.reduce((acc, entry) => {
      const code = typeof entry.code === 'string' ? entry.code : 'UNKNOWN';
      acc[code] = (acc[code] ?? 0) + 1;
      return acc;
    }, {}),
    outcomes,
    firstTokenMs: stats(completed.map((entry) => entry.firstTokenMs)),
    durationMs: stats(completed.map((entry) => entry.durationMs)),
    searchMs: stats(completed.map((entry) => entry.searchMs)),
    rerankMs: stats(completed.map((entry) => entry.rerankMs)),
    contextMs: stats(completed.map((entry) => entry.contextMs)),
    generationMs: stats(completed.map((entry) => entry.generationMs)),
  };
  console.log(JSON.stringify(summary, null, 2));
}

try {
  main();
} catch (error) {
  console.error(`summarize failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
