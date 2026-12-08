import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { AppConfigService } from '../src/config/app-config.service';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../src/infrastructure/storage/object-storage.port';
import { StorageModule } from '../src/infrastructure/storage/storage.module';

describe('S3 storage adapter', () => {
  let moduleRef: TestingModule;
  let storage: ObjectStorage;
  let config: AppConfigService;
  const key = `t005/${randomUUID()}.txt`;
  const shortTtlKey = `t005/${randomUUID()}-short.txt`;
  const content = 'hello kb-platform';

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, StorageModule],
    }).compile();
    await moduleRef.init();
    storage = moduleRef.get<ObjectStorage>(OBJECT_STORAGE);
    config = moduleRef.get(AppConfigService);
  });

  afterAll(async () => {
    if (storage) {
      await storage.delete(key).catch(() => undefined);
      await storage.delete(shortTtlKey).catch(() => undefined);
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  it('uploads, downloads, and serves a private presigned URL', async () => {
    await storage.ensureBucket();
    await storage.upload(key, Buffer.from(content), 'text/plain');

    const downloaded = await storage.download(key);
    expect(downloaded.toString()).toBe(content);

    const url = await storage.presignGet(key, 60);
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('60');

    const response = await fetch(url);
    expect(response.ok).toBe(true);
    expect(await response.text()).toBe(content);

    const publicUrl = `${config.s3Endpoint.replace(/\/$/, '')}/${config.s3Bucket}/${key}`;
    const publicResponse = await fetch(publicUrl);
    expect(publicResponse.status).toBe(403);
  });

  it('defaults to one hour and accepts exactly two hours', async () => {
    const defaultUrl = await storage.presignGet(key);
    expect(new URL(defaultUrl).searchParams.get('X-Amz-Expires')).toBe('3600');

    const maxUrl = await storage.presignGet(key, 7200);
    expect(new URL(maxUrl).searchParams.get('X-Amz-Expires')).toBe('7200');

    await expect(storage.presignGet(key, 0)).rejects.toThrow(/7200/);
  });

  it('rejects a TTL above two hours', async () => {
    await expect(storage.presignGet(key, 7201)).rejects.toThrow(/7200/);
  });

  it('rejects a presigned URL after it expires', async () => {
    await storage.upload(shortTtlKey, Buffer.from(content), 'text/plain');
    const url = await storage.presignGet(shortTtlKey, 1);

    await new Promise((resolve) => setTimeout(resolve, 3000));

    const response = await fetch(url);
    expect(response.status).toBe(403);
  });

  it('rejects an invalid object key', async () => {
    await expect(storage.upload('/absolute', Buffer.from(content))).rejects.toThrow(
      /Invalid object key/,
    );
  });
});
