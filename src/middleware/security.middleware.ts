import type { MiddlewareHandler } from 'hono'
import type { HonoEnv } from '../app/types'
import { SECURITY } from '../config/constants'
import { ValidationError } from '../utils/errors'

/**
 * Security headers on every response + request-size enforcement.
 * CSP is intentionally not set for a pure JSON API beyond `frame-ancestors`/
 * `object-base` defaults; tighten if the worker ever serves HTML.
 */
export function securityHeadersMiddleware(): MiddlewareHandler<HonoEnv> {
  return async function security(c, next) {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
    c.header('Cross-Origin-Resource-Policy', 'same-site')
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    if (c.req.url.startsWith('https://')) {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    }
  }
}

/** Rejects oversized bodies early so handlers never buffer unbounded input. */
export function requestBodyLimitMiddleware(): MiddlewareHandler<HonoEnv> {
  return async function limit(c, next) {
    const contentLength = c.req.header('Content-Length')
    if (
      contentLength !== undefined &&
      Number.isFinite(Number(contentLength)) &&
      Number(contentLength) > SECURITY.MAX_BODY_BYTES
    ) {
      throw new ValidationError('Request body too large')
    }
    await next()
  }
}
