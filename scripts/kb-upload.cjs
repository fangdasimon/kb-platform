// Batch-upload documents through the local HTTP API and wait for indexing.
// Usage:
//   pnpm kb:upload --kb <uuid> --dir ./docs
//   pnpm kb:upload --kb <uuid> --file ./制度.pdf
const { readdirSync, readFileSync, statSync } = require('node:fs');
const { extname, join, basename } = require('node:path');

require('dotenv').config({ quiet: true });

const SUPPORTED_EXTENSIONS = new Set(['.pdf', '.md', '.txt', '.docx']);
const DEFAULT_API = 'http://127.0.0.1:3000';
const DEFAULT_TIMEOUT_MS = 180_000;
// Local/development identity; P3 requires an active employee for uploads.
const UNION_ID = process.env.DEMO_UNION_ID || 'demo-union-001';

function parseArgs(argv) {
  const args = { classification: 1, timeoutMs: DEFAULT_TIMEOUT_MS, api: DEFAULT_API };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      continue;
    }
    const name = arg.slice(2);
    if (name === 'help') {
      args.help = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`missing value for --${name}`);
    }
    index += 1;
    if (name === 'classification') {
      args.classification = Number(value);
    } else if (name === 'timeout') {
      args.timeoutMs = Number(value) * 1000;
    } else if (name === 'acl-group') {
      const groupIds = String(value)
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      args.aclGroupIds = [...(args.aclGroupIds ?? []), ...groupIds];
    } else {
      args[name] = value;
    }
  }
  return args;
}

function usage() {
  console.log(`Usage:
  pnpm kb:upload --kb <uuid> --dir <path> [--api http://127.0.0.1:3000] [--classification 0|1|2]
  pnpm kb:upload --kb <uuid> --file <path> [--title <title>]
  [--acl-group <uuid>[,<uuid>...]]

Without --acl-group the API applies the KB default ACL (owner department
subtree plus KB-bound groups) after T-036. Pass --acl-group to give imported
documents an explicit ACL.`);
}

function listDocuments(target) {
  const stats = statSync(target);
  if (stats.isFile()) {
    return [target];
  }
  const files = [];
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const path = join(target, entry.name);
    if (entry.isDirectory()) {
      files.push(...listDocuments(path));
    } else if (SUPPORTED_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      files.push(path);
    }
  }
  return files.sort();
}

async function uploadFile(api, kbId, file, options) {
  const headers = {
    'content-type': 'application/octet-stream',
    'x-kb-id': kbId,
    'x-union-id': UNION_ID,
    'x-file-name': encodeURIComponent(basename(file)),
    'x-file-type': extname(file).replace('.', '').toLowerCase(),
    'x-classification': String(options.classification),
  };
  if (options.title) {
    headers['x-title'] = encodeURIComponent(options.title);
  }
  if (options.aclGroupIds?.length) {
    headers['x-acl-group-ids'] = JSON.stringify(options.aclGroupIds);
  }

  const response = await fetch(`${api}/documents`, {
    method: 'POST',
    headers,
    body: readFileSync(file),
  });

  if (response.status === 409) {
    return { duplicate: true };
  }
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`upload failed with HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
  return response.json();
}

async function waitForDocument(api, documentId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(`${api}/documents/${documentId}`, {
      headers: { 'x-union-id': UNION_ID },
    });
    if (!response.ok) {
      throw new Error(`status failed with HTTP ${response.status}`);
    }
    const status = await response.json();
    if (status.status === 'completed' || status.status === 'failed') {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`document ${documentId} did not finish within ${timeoutMs}ms`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.kb || (!args.dir && !args.file)) {
    usage();
    process.exitCode = args.help ? 0 : 1;
    return;
  }
  if (
    !Number.isInteger(args.classification) ||
    args.classification < 0 ||
    args.classification > 2
  ) {
    throw new Error('--classification must be 0, 1 or 2');
  }

  const api = args.api.replace(/\/$/, '');
  const files = listDocuments(args.dir ?? args.file);
  if (files.length === 0) {
    throw new Error('no supported documents found');
  }

  let completed = 0;
  let duplicates = 0;
  let failed = 0;

  for (const [index, file] of files.entries()) {
    const label = `[${index + 1}/${files.length}] ${file}`;
    try {
      const upload = await uploadFile(api, args.kb, file, args);
      if (upload.duplicate) {
        duplicates += 1;
        console.log(`${label}: skipped (already exists)`);
        continue;
      }
      const status = await waitForDocument(api, upload.documentId, args.timeoutMs);
      if (status.status === 'completed') {
        completed += 1;
        console.log(`${label}: completed`);
      } else {
        failed += 1;
        console.error(
          `${label}: ${status.status} ${status.errorCode ?? ''} ${status.errorMessage ?? ''}`.trim(),
        );
      }
    } catch (error) {
      failed += 1;
      console.error(`${label}: failed (${error.message})`);
    }
  }

  console.log(JSON.stringify({ total: files.length, completed, duplicates, failed }, null, 2));
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(`kb:upload failed: ${error.message}`);
  process.exitCode = 1;
});
