/**
 * Idempotency middleware for critical POST endpoints (payments, orders, etc.).
 *
 * Clients send `Idempotency-Key: <uuid>`. The first request's JSON response is
 * cached in KV for 24h; a replayed request with the same key + same payload
 * hash returns the stored response without re-executing. Same key with a
 * *different* payload returns 409 — that indicates a client bug.
 */
import type { MiddlewareHandler } from 'hono'
import type { HonoEnv } from '../app/types'
import { CACHE_TTL } from '../config/constants'
import { sha256Hex } from '../lib/crypto'
import { ConflictError, ValidationError } from '../utils/errors'

const IDEMPOTENT_METHODS = new Set(['POST', 'PATCH'])
const HEADER = 'Idempotency-Key'

interface CachedResponse {
  status: number
  body: unknown
}

export function idempotencyMiddleware(): MiddlewareHandler<HonoEnv> {
  return async function idempotency(c, next) {
    const method = c.req.method
    if (!IDEMPOTENT_METHODS.has(method)) {
      await next()
      return
    }
    const config = c.get('config')
    const key = c.req.header(HEADER)
    if (!key) {
      await next()
      return
    }
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(key)) {
      throw new ValidationError('Idempotency-Key must be 8-128 URL-safe characters')
    }

    const identity = c.get('auth')?.userId ?? c.req.header('CF-Connecting-IP') ?? 'anonymous'
    let payloadHash = 'no-body'
    if (method === 'POST' || method === 'PATCH') {
      const raw = await c.req.raw.clone().text()
      payloadHash = await sha256Hex(raw)
    }
    const kvKey = `idem:${identity}:${method}:${c.req.path}:${key}`
    const fingerprint = await sha256Hex(`${kvKey}:${payloadHash}`)

    const cached = await config.CACHE.get<CachedResponse & { fingerprint: string }>(kvKey, 'json')
    if (cached) {
      if (cached.fingerprint !== fingerprint) {
        throw new ConflictError('Idempotency-Key reused with a different request payload')
      }
      c.header('Idempotent-Replay', 'true')
      return c.json(cached.body as Record<string, unknown>, cached.status as 200)
    }

    await next()

    // Only cache successful JSON responses — failures should be retried by clients.
    const status = c.res.status
    if (
      status >= 200 &&
      status < 300 &&
      c.res.headers.get('content-type')?.includes('application/json')
    ) {
      const body = (await c.res.json()) as unknown
      await config.CACHE.put(kvKey, JSON.stringify({ status, body, fingerprint }), {
        expirationTtl: CACHE_TTL.IDEMPOTENCY_RECORD_SECONDS,
      })
      c.res = new Response(JSON.stringify(body), {
        status,
        headers: new Headers({
          'content-type': 'application/json',
          'X-Request-Id': c.get('requestId') ?? '',
        }),
      })
    }
  }
}
