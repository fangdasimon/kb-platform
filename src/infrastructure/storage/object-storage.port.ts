export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

export interface ObjectStorage {
  ensureBucket(): Promise<void>;
  upload(key: string, body: Uint8Array, contentType?: string): Promise<void>;
  download(key: string): Promise<Buffer>;
  presignGet(key: string, expiresInSeconds?: number): Promise<string>;
  delete(key: string): Promise<void>;
}
