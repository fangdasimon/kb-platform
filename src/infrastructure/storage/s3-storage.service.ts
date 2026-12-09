import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import type { ObjectStorage } from './object-storage.port';

const DEFAULT_PRESIGN_TTL_SECONDS = 3600;
const MAX_PRESIGN_TTL_SECONDS = 7200;

interface AwsError extends Error {
  $metadata?: { httpStatusCode?: number };
}

function isNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const awsError = error as AwsError;
  return (
    awsError.name === 'NotFound' ||
    awsError.name === 'NoSuchBucket' ||
    awsError.$metadata?.httpStatusCode === 404
  );
}

function isAlreadyExistsError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  // BucketAlreadyExists means another account owns the global bucket name on AWS.
  // Only the same-owner case is a safe idempotent success.
  return error.name === 'BucketAlreadyOwnedByYou';
}

@Injectable()
export class S3StorageService implements ObjectStorage {
  private readonly logger = new Logger(S3StorageService.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private ensurePromise?: Promise<void>;

  constructor(config: AppConfigService) {
    this.bucket = config.s3Bucket;
    this.client = new S3Client({
      endpoint: config.s3Endpoint,
      region: config.s3Region,
      forcePathStyle: config.s3ForcePathStyle,
      credentials: {
        accessKeyId: config.s3AccessKeyId,
        secretAccessKey: config.s3SecretAccessKey,
      },
    });
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.logger.log(`Created bucket ${this.bucket}`);
      } catch (createError) {
        if (!isAlreadyExistsError(createError)) {
          throw createError;
        }
      }
    }
  }

  async upload(key: string, body: Uint8Array, contentType?: string): Promise<void> {
    await this.ensureReady();
    this.assertKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async download(key: string): Promise<Buffer> {
    await this.ensureReady();
    this.assertKey(key);
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );

    if (!response.Body) {
      throw new Error(`Object ${key} has no body`);
    }

    return Buffer.from(await response.Body.transformToByteArray());
  }

  async presignGet(key: string, expiresInSeconds = DEFAULT_PRESIGN_TTL_SECONDS): Promise<string> {
    await this.ensureReady();
    this.assertKey(key);
    if (
      !Number.isInteger(expiresInSeconds) ||
      expiresInSeconds < 1 ||
      expiresInSeconds > MAX_PRESIGN_TTL_SECONDS
    ) {
      throw new Error(`Presigned URL TTL must be between 1 and ${MAX_PRESIGN_TTL_SECONDS} seconds`);
    }

    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }

  async delete(key: string): Promise<void> {
    await this.ensureReady();
    this.assertKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  private async ensureReady(): Promise<void> {
    this.ensurePromise ??= this.ensureBucket();
    try {
      await this.ensurePromise;
    } catch (error) {
      this.ensurePromise = undefined;
      throw error;
    }
  }

  private assertKey(key: string): void {
    if (key.length === 0 || key.length > 1024 || key.startsWith('/') || key.includes('\0')) {
      throw new Error('Invalid object key');
    }
  }
}
