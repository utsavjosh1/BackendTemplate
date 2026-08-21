/**
 * Storage abstraction so the rest of the codebase never touches an R2 binding
 * directly. Swap in S3/Supabase Storage implementations without touching callers.
 *
 * Note on "presigned" uploads: R2 bindings do not issue presigned PUT URLs;
 * presigning requires S3-compatible credentials + SigV4. For files within the
 * Worker request limit we accept direct upload (validated); for larger flows,
 * implement `createUploadUrl()` with an AWS-SigV4 signer against the R2 S3 API.
 */
import type { Upload } from '../db/schema'
import { ExternalServiceError } from '../utils/errors'

export interface StoredObject {
  key: string
  size: number
  contentType: string | undefined
  uploadedAt: Date
}

export interface PutObjectInput {
  key: string
  body: ArrayBuffer | ReadableStream | string
  contentType: string
}

export interface StorageService {
  put(input: PutObjectInput): Promise<StoredObject>
  get(key: string): Promise<{ body: ReadableStream; contentType?: string; size: number } | null>
  head(key: string): Promise<StoredObject | null>
  delete(key: string): Promise<void>
}

export class R2StorageService implements StorageService {
  constructor(private readonly bucket: R2Bucket) {}

  async put(input: PutObjectInput): Promise<StoredObject> {
    try {
      const result = await this.bucket.put(input.key, input.body, {
        httpMetadata: { contentType: input.contentType },
      })
      return {
        key: result.key,
        size: result.size,
        contentType: result.httpMetadata?.contentType,
        uploadedAt: result.uploaded,
      }
    } catch (error) {
      throw new ExternalServiceError('r2', { cause: error })
    }
  }

  async get(
    key: string,
  ): Promise<{ body: ReadableStream; contentType?: string; size: number } | null> {
    const obj = await this.bucket.get(key)
    if (!obj) return null
    return { body: obj.body, contentType: obj.httpMetadata?.contentType, size: obj.size }
  }

  async head(key: string): Promise<StoredObject | null> {
    const obj = await this.bucket.head(key)
    if (!obj) return null
    return {
      key: obj.key,
      size: obj.size,
      contentType: obj.httpMetadata?.contentType,
      uploadedAt: obj.uploaded,
    }
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key)
  }
}

/** Build a deterministic, user-scoped object key. Never trust client filenames as keys. */
export function buildObjectKey(userId: string, uploadId: string, fileName: string): string {
  const safeName = fileName.replaceAll(/[^a-zA-Z0-9._-]/g, '_').slice(-64)
  return `uploads/${userId}/${uploadId}/${safeName}`
}

export function mapUploadRow(
  row: Pick<Upload, 'id' | 'key' | 'fileName' | 'contentType' | 'sizeBytes'>,
): {
  id: string
  fileName: string
  contentType: string
  sizeBytes: number
} {
  return {
    id: row.id,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
  }
}
