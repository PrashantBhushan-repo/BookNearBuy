import {
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import type { StorageEnv } from '../config/env.js';

export interface StoredObject {
  body: Buffer;
  contentType: string;
}

/**
 * The few things we do with files. Code depends on this interface, not on S3, so tests can use
 * the in-memory version and production can move from SeaweedFS to S3 or GCS by configuration.
 */
export interface ObjectStorage {
  put(key: string, body: Buffer | string, contentType: string): Promise<void>;
  /** Null when there is no such object. */
  get(key: string): Promise<StoredObject | null>;
}

export function createS3Storage(env: StorageEnv): ObjectStorage {
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    // SeaweedFS and MinIO serve buckets as paths (/bucket/key), not subdomains.
    forcePathStyle: true,
  });
  const Bucket = env.S3_BUCKET;

  return {
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
    async get(key) {
      try {
        const result = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        if (!result.Body) return null;
        return {
          body: Buffer.from(await result.Body.transformToByteArray()),
          contentType: result.ContentType ?? 'application/octet-stream',
        };
      } catch (error) {
        if (error instanceof NoSuchKey) return null;
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
          return null;
        throw error;
      }
    },
  };
}

/** For tests and local experiments. Keeps everything in a Map. */
export function createMemoryStorage(): ObjectStorage & { keys(): string[] } {
  const objects = new Map<string, StoredObject>();
  return {
    async put(key, body, contentType) {
      objects.set(key, { body: Buffer.from(body), contentType });
    },
    async get(key) {
      return objects.get(key) ?? null;
    },
    keys: () => [...objects.keys()].sort(),
  };
}
