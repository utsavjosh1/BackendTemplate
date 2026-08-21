/**
 * Uploads module. Files go straight into R2 via the binding (validated,
 * size-capped); metadata lives in D1 through the repository layer. For flows
 * needing larger files, implement a SigV4 presigner against the R2 S3 API
 * behind the same StorageService interface.
 */

import { zValidator } from '@hono/zod-validator'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { HonoEnv } from '../../app/types'
import { UPLOADS } from '../../config/constants'
import { getConfig } from '../../config/env'
import { createDb, type Database } from '../../db'
import { randomToken } from '../../lib/crypto'
import { ok } from '../../lib/response'
import { requireAuth } from '../../middleware/auth.middleware'
import { buildObjectKey, R2StorageService } from '../../services/storage.service'
import { AuthorizationError, NotFoundError, ValidationError } from '../../utils/errors'
import { UploadsRepository } from './uploads.repository'

const uploadParams = z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) })

export const uploadsRoutes = new Hono<HonoEnv>()

function services(c: Context<HonoEnv>): { db: Database; storage: R2StorageService } {
  const config = getConfig(c.env)
  return { db: createDb(config.DB), storage: new R2StorageService(config.BUCKET) }
}

uploadsRoutes.use('*', requireAuth())

/** POST /uploads — direct upload (multipart/form-data with a `file` field). */
uploadsRoutes.post('/', async (c) => {
  const auth = c.get('auth')
  if (!auth) throw new Error('unreachable')
  const { db, storage } = services(c)
  const repo = new UploadsRepository(db)

  const form = await c.req.formData()
  // workers-types' FormData.get() is typed `string | null` even though Workers
  // deliver files as File objects; this structural view is the honest workaround.
  const entry = form.get('file') as unknown as
    | { type: string; size: number; name: string; arrayBuffer(): Promise<ArrayBuffer> }
    | string
    | null
  const fileNameRaw = form.get('fileName')

  if (!entry || typeof entry === 'string') throw new ValidationError("Missing 'file' field")
  const file = entry
  // Never trust the declared content type alone: allowlist + size cap.
  const contentType = file.type || 'application/octet-stream'
  if (!UPLOADS.ALLOWED_CONTENT_TYPES.includes(contentType)) {
    throw new ValidationError(`Content type not allowed: ${contentType}`)
  }
  if (file.size > UPLOADS.MAX_FILE_BYTES) {
    throw new ValidationError(`File exceeds ${UPLOADS.MAX_FILE_BYTES} bytes`)
  }

  const id = randomToken(12)
  const safeName =
    typeof fileNameRaw === 'string' && fileNameRaw.length > 0 ? fileNameRaw : file.name || 'upload'
  const key = buildObjectKey(auth.userId, id, safeName)

  const stored = await storage.put({ key, body: await file.arrayBuffer(), contentType })
  await repo.create({
    id,
    userId: auth.userId,
    key: stored.key,
    fileName: safeName,
    contentType,
    sizeBytes: stored.size,
  })

  return c.json(
    ok({
      id,
      fileName: safeName,
      contentType,
      sizeBytes: stored.size,
      uploadedAt: stored.uploadedAt.toISOString(),
    }),
    201,
  )
})

/** GET /uploads — list the caller's uploads. */
uploadsRoutes.get(
  '/',
  zValidator('query', z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) })),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable')
    const { limit } = c.req.valid('query')
    const rows = await new UploadsRepository(services(c).db).listByUser(auth.userId, limit)
    return c.json(
      ok(
        rows.map((row) => ({
          id: row.id,
          fileName: row.fileName,
          contentType: row.contentType,
          sizeBytes: row.sizeBytes,
          createdAt: row.createdAt,
        })),
      ),
    )
  },
)

/** GET /uploads/:id — JSON metadata, or the object bytes when Accept asks for it. */
uploadsRoutes.get('/:id', async (c) => {
  const auth = c.get('auth')
  if (!auth) throw new Error('unreachable')
  const { db, storage } = services(c)

  const params = uploadParams.parse(c.req.param())
  const repo = new UploadsRepository(db)
  const row = await repo.findActive(params.id)
  if (!row) throw new NotFoundError('Upload')
  if (row.userId !== auth.userId && auth.platformRole !== 'admin') throw new AuthorizationError()

  const accept = c.req.header('Accept') ?? ''
  if (accept.includes('application/json')) {
    return c.json(
      ok({
        id: row.id,
        fileName: row.fileName,
        contentType: row.contentType,
        sizeBytes: row.sizeBytes,
        createdAt: row.createdAt,
      }),
    )
  }

  // Stream object bytes: R2 -> edge -> client.
  const object = await storage.get(row.key)
  if (!object) throw new NotFoundError('Upload content')
  return new Response(object.body, {
    headers: {
      'content-type': object.contentType ?? 'application/octet-stream',
      'content-length': String(object.size),
      'content-disposition': `attachment; filename="${row.fileName.replace(/[^\w.-]/g, '_')}"`,
    },
  })
})

/** DELETE /uploads/:id — soft-delete metadata then remove the object (idempotent in R2). */
uploadsRoutes.delete('/:id', async (c) => {
  const auth = c.get('auth')
  if (!auth) throw new Error('unreachable')
  const { db, storage } = services(c)

  const params = uploadParams.parse(c.req.param())
  const repo = new UploadsRepository(db)
  const row = await repo.findActive(params.id)
  if (!row) throw new NotFoundError('Upload')
  if (row.userId !== auth.userId && auth.platformRole !== 'admin') throw new AuthorizationError()

  await repo.markDeleted(row.id)
  await storage.delete(row.key)
  return c.body(null, 204)
})
