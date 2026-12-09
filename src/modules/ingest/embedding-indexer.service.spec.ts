import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import type { EmbeddingProvider } from '../../infrastructure/model/embedding-provider.port';
import type {
  EmbeddableChunk,
  EmbeddingIndexerRepository,
  EmbeddingRecord,
} from './embedding-indexer.repository';
import { EmbeddingIndexerService } from './embedding-indexer.service';

const dimension = 3;
const config = { embeddingDim: dimension } as unknown as AppConfigService;

function makeChunks(count: number): EmbeddableChunk[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `chunk-${index}`,
    kbId: 'kb-1',
    content: `content ${index}`,
    aclGroupIds: [],
    classification: 1,
  }));
}

function makeRepository(chunks: EmbeddableChunk[]) {
  const saveEmbeddings = vi.fn<(rows: EmbeddingRecord[]) => Promise<void>>();
  saveEmbeddings.mockResolvedValue(undefined);
  const repository: EmbeddingIndexerRepository = {
    listChildChunks: vi.fn().mockResolvedValue(chunks),
    saveEmbeddings,
  };
  return { repository, saveEmbeddings };
}

function makeProvider(vectorFor: (text: string) => number[]) {
  const embedBatch = vi.fn<(texts: string[]) => Promise<number[][]>>();
  embedBatch.mockImplementation((texts) => Promise.resolve(texts.map(vectorFor)));
  const provider: EmbeddingProvider = {
    embed: (text) => Promise.resolve(vectorFor(text)),
    embedBatch,
  };
  return { provider, embedBatch };
}

describe('EmbeddingIndexerService', () => {
  it('indexes child chunks in batches of 100', async () => {
    const { repository, saveEmbeddings } = makeRepository(makeChunks(205));
    const { provider, embedBatch } = makeProvider((text) => [text.length, 0, 1]);
    const service = new EmbeddingIndexerService(provider, repository, config);

    const result = await service.indexDocument('doc-1');

    expect(result).toEqual({ indexed: 205, batches: 3 });
    expect(embedBatch.mock.calls.map(([texts]) => texts.length)).toEqual([100, 100, 5]);
    expect(saveEmbeddings).toHaveBeenCalledTimes(3);
    const saved = saveEmbeddings.mock.calls.flatMap(([rows]) => rows);
    expect(saved).toHaveLength(205);
    expect(saved[0]).toMatchObject({
      chunkId: 'chunk-0',
      kbId: 'kb-1',
      dimension,
      content: 'content 0',
      classification: 1,
    });
  });

  it('rejects a vector with the wrong dimension before saving that batch', async () => {
    const { repository, saveEmbeddings } = makeRepository(makeChunks(2));
    const { provider } = makeProvider(() => [1, 2]);
    const service = new EmbeddingIndexerService(provider, repository, config);

    await expect(service.indexDocument('doc-1')).rejects.toThrowError(/dimension/);
    expect(saveEmbeddings).not.toHaveBeenCalled();
  });

  it('rejects a document with no child chunks', async () => {
    const { repository } = makeRepository([]);
    const { provider } = makeProvider(() => [1, 2, 3]);
    const service = new EmbeddingIndexerService(provider, repository, config);

    await expect(service.indexDocument('doc-1')).rejects.toThrowError(/no child chunks/);
  });

  it('rejects a batch whose vector count does not match the chunks', async () => {
    const { repository, saveEmbeddings } = makeRepository(makeChunks(2));
    const provider: EmbeddingProvider = {
      embed: () => Promise.resolve([1, 2, 3]),
      embedBatch: () => Promise.resolve([[1, 2, 3]]),
    };
    const service = new EmbeddingIndexerService(provider, repository, config);

    await expect(service.indexDocument('doc-1')).rejects.toThrowError(/count/);
    expect(saveEmbeddings).not.toHaveBeenCalled();
  });
});
