import type { MiddlewareHandler } from 'hono'
import type { HonoEnv } from '../app/types'

/**
 * Assigns a unique id to every request (honoring an incoming X-Request-Id),
 * exposed to clients via response header for support/debug correlation.
 */
const REQUEST_ID_HEADER = 'X-Request-Id'

export function requestIdMiddleware(): MiddlewareHandler<HonoEnv> {
  return async function requestId(c, next) {
    const incoming = c.req.header(REQUEST_ID_HEADER)
    const id =
      incoming !== undefined && /^[a-zA-Z0-9_-]{8,64}$/.test(incoming)
        ? incoming
        : crypto.randomUUID()
    c.set('requestId', id)
    await next()
    c.header(REQUEST_ID_HEADER, id)
  }
}
