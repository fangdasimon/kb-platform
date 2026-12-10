// Creates/reuses a WeKnora KB and imports the same eval corpus.
// Usage: WEKNORA_TOKEN=... pnpm eval:weknora:prepare [--name "P2 Eval Corpus"]
const { readdirSync, readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

require('dotenv').config();

const DEFAULT_BASE_URL = 'http://127.0.0.1:8080';
const DEFAULT_NAME = 'P2 Eval Corpus';
const DEFAULT_DIR = 'docs/evals/fixtures/corpus';
const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 300_000;

function parseArgs(argv) {
  const args = { 'base-url': DEFAULT_BASE_URL, name: DEFAULT_NAME, dir: DEFAULT_DIR };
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
  const token = process.env.WEKNORA_TOKEN;
  if (!token) {
    throw new Error('set WEKNORA_TOKEN');
  }
  const baseUrl = args['base-url'].replace(/\/$/, '');
  const files = readdirSync(resolve(args.dir))
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .sort();

  const knowledgeBases = await api(baseUrl, token, '/api/v1/knowledge-bases');
  let kb = (knowledgeBases.data ?? []).find((item) => item.name === args.name);

  if (!kb) {
    const template = (knowledgeBases.data ?? [])[0];
    if (!template) {
      throw new Error('WeKnora has no knowledge base to copy model ids from');
    }
    const detail = await api(baseUrl, token, `/api/v1/knowledge-bases/${template.id}`);
    kb = (
      await api(baseUrl, token, '/api/v1/knowledge-bases', {
        method: 'POST',
        body: JSON.stringify({
          name: args.name,
          type: 'document',
          embedding_model_id: detail.data.embedding_model_id,
          summary_model_id: detail.data.summary_model_id,
        }),
      })
    ).data;
    console.log(`created WeKnora KB ${kb.id}`);
  } else {
    console.log(`reusing WeKnora KB ${kb.id}`);
  }

  const existing = await listKnowledge(baseUrl, token, kb.id);
  const existingTitles = new Set(existing.map((item) => item.title));

  for (const file of files) {
    if (existingTitles.has(file)) {
      console.log(`skip ${file} (already exists)`);
      continue;
    }

    const form = new FormData();
    form.append('file', new Blob([readFileSync(join(resolve(args.dir), file))]), file);
    form.append('fileName', file);
    const response = await fetch(`${baseUrl}/api/v1/knowledge-bases/${kb.id}/knowledge/file`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (!response.ok) {
      throw new Error(`${file} upload failed: ${response.status} ${await response.text()}`);
    }
    console.log(`uploaded ${file}`);
  }

  await waitForIndexing(baseUrl, token, kb.id, files);
  console.log(`WEKNORA_KB_ID=${kb.id}`);
}

async function api(baseUrl, token, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(`${path} failed: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function listKnowledge(baseUrl, token, kbId) {
  const response = await api(
    baseUrl,
    token,
    `/api/v1/knowledge-bases/${kbId}/knowledge?page=1&page_size=200`,
  );
  return response.data ?? [];
}

async function waitForIndexing(baseUrl, token, kbId, files) {
  const deadline = Date.now() + POLL_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const items = await listKnowledge(baseUrl, token, kbId);
    const relevant = items.filter((item) => files.includes(item.title));
    const completed = relevant.filter((item) => item.parse_status === 'completed');
    if (relevant.length === files.length && completed.length === files.length) {
      return;
    }
    await delay(POLL_INTERVAL_MS);
  }

  throw new Error('WeKnora indexing did not finish in time');
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
