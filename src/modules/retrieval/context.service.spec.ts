import { describe, expect, it, vi } from 'vitest';

import { ContextService } from './context.service';
import type { RankedCandidate } from './mmr';
import type { RetrievalRepository, RetrievalScope } from './retrieval.repository';

const scope: RetrievalScope = {
  aclGroupIds: ['00000000-0000-4000-8000-0000000000aa'],
  maxClassification: 2,
};

function candidate(chunkId: string): RankedCandidate {
  return {
    chunkId,
    documentId: 'doc-1',
    documentTitle: '制度',
    content: `hit-${chunkId}`,
    parentId: 'parent',
    chunkIndex: 1,
    rrfScore: 0.02,
    rerankScore: 0.9,
    compositeScore: 0.9,
  };
}

function createService(chunks: unknown[] | Error): {
  service: ContextService;
  findDocumentChunks: ReturnType<typeof vi.fn>;
} {
  const findDocumentChunks = vi.fn(() =>
    chunks instanceof Error ? Promise.reject(chunks) : Promise.resolve(chunks),
  );
  const repository = { findDocumentChunks } as unknown as RetrievalRepository;

  return { service: new ContextService(repository), findDocumentChunks };
}

describe('ContextService', () => {
  it('loads chunks for every candidate document and expands parents', async () => {
    const { service, findDocumentChunks } = createService([
      { id: 'parent', docId: 'doc-1', parentId: null, chunkIndex: 0, content: 'P'.repeat(400) },
      { id: 'child', docId: 'doc-1', parentId: 'parent', chunkIndex: 1, content: 'hit-child' },
    ]);

    const contexts = await service.expand([candidate('child')], scope);

    expect(findDocumentChunks).toHaveBeenCalledWith(['doc-1'], scope);
    expect(contexts[0]?.content).toBe('P'.repeat(400));
    expect(contexts[0]?.chunkId).toBe('child');
  });

  it('falls back to hit content when chunks cannot be loaded', async () => {
    const { service } = createService(new Error('db down'));

    const contexts = await service.expand([candidate('child')], scope);

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.content).toBe('hit-child');
  });

  it('skips the parent lookup when parentLookup is disabled', async () => {
    const { service, findDocumentChunks } = createService([
      { id: 'parent', docId: 'doc-1', parentId: null, chunkIndex: 0, content: 'P'.repeat(400) },
      { id: 'child', docId: 'doc-1', parentId: 'parent', chunkIndex: 1, content: 'hit-child' },
    ]);

    const contexts = await service.expand([candidate('child')], scope, { parentLookup: false });

    expect(findDocumentChunks).not.toHaveBeenCalled();
    expect(contexts[0]?.content).toBe('hit-child');
  });

  it('returns an empty list without querying for no candidates', async () => {
    const { service, findDocumentChunks } = createService([]);

    await expect(service.expand([], scope)).resolves.toEqual([]);
    expect(findDocumentChunks).not.toHaveBeenCalled();
  });
});
