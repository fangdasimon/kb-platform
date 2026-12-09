import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  chunkMarkdownParentChild,
  DEFAULT_CHILD_CHUNK_OVERLAP,
  DEFAULT_CHILD_CHUNK_SIZE,
  DEFAULT_PARENT_CHUNK_SIZE,
} from './parent-child-chunker';

const GOLDEN_DIR = join(process.cwd(), 'test/fixtures/chunker/golden');
const UPDATE_GOLDEN = process.env.UPDATE_GOLDEN === '1';

const DOCUMENTS = [
  { path: 'docs/SPEC.md', golden: 'spec.json' },
  { path: 'docs/RUNBOOK.md', golden: 'runbook.json' },
  { path: 'docs/REVIEW.md', golden: 'review.json' },
  { path: 'docs/adr/0004-pg-paradedb-dual-index.md', golden: 'adr-0004.json' },
  { path: 'deploy/demo/employee-handbook.md', golden: 'employee-handbook.json' },
] as const;

interface GoldenChild {
  contentLength: number;
  contentDigest: string;
}

interface GoldenParent {
  contextHeader: string;
  contentLength: number;
  contentDigest: string;
  children: GoldenChild[];
}

interface GoldenSnapshot {
  document: string;
  parentCount: number;
  childCount: number;
  parents: GoldenParent[];
}

describe('chunker golden snapshots', () => {
  it('locks the SPEC §7.4 parent/child parameters', () => {
    expect([
      DEFAULT_PARENT_CHUNK_SIZE,
      DEFAULT_CHILD_CHUNK_SIZE,
      DEFAULT_CHILD_CHUNK_OVERLAP,
    ]).toEqual([4096, 384, 76]);
  });

  for (const document of DOCUMENTS) {
    it(`matches the golden snapshot for ${document.path}`, async () => {
      const markdown = await readFile(join(process.cwd(), document.path), 'utf8');
      const snapshot = buildSnapshot(document.path, markdown);

      for (const parent of snapshot.parents) {
        expect(parent.contentLength).toBeLessThanOrEqual(DEFAULT_PARENT_CHUNK_SIZE);
        expect(parent.children.length).toBeGreaterThan(0);
        for (const child of parent.children) {
          expect(child.contentLength).toBeGreaterThan(0);
          expect(child.contentLength).toBeLessThanOrEqual(DEFAULT_CHILD_CHUNK_SIZE);
        }
      }

      const goldenPath = join(GOLDEN_DIR, document.golden);
      if (UPDATE_GOLDEN) {
        await mkdir(dirname(goldenPath), { recursive: true });
        await writeFile(goldenPath, `${JSON.stringify(snapshot, null, 2)}\n`);
        return;
      }

      const expected = JSON.parse(await readFile(goldenPath, 'utf8')) as GoldenSnapshot;
      expect(snapshot).toEqual(expected);
    });
  }
});

function buildSnapshot(document: string, markdown: string): GoldenSnapshot {
  const parents = chunkMarkdownParentChild(markdown);
  return {
    document,
    parentCount: parents.length,
    childCount: parents.reduce((total, parent) => total + parent.children.length, 0),
    parents: parents.map((parent) => ({
      contextHeader: parent.contextHeader,
      contentLength: parent.content.length,
      contentDigest: digest(parent.content),
      children: parent.children.map((child) => ({
        contentLength: child.content.length,
        contentDigest: digest(child.content),
      })),
    })),
  };
}

function digest(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}
