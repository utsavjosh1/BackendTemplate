/**
 * Per-request structured logger + access log.
 * Runs after requestId/auth so logs carry correlation ids and identity.
 */
import type { MiddlewareHandler } from 'hono'
import type { HonoEnv } from '../app/types'
import { getConfig } from '../config/env'
import { createLogger, type Logger } from '../lib/logger'

export function loggingMiddleware(): MiddlewareHandler<HonoEnv> {
  return async function logging(c, next) {
    const config = getConfig(c.env)
    const logger = createLogger(config.LOG_LEVEL, {
      requestId: c.get('requestId'),
      method: c.req.method,
      path: c.req.path,
      environment: config.ENVIRONMENT,
    })
    c.set('logger', logger)

    const startedAt = Date.now()
    await next()

    const userId = c.get('auth')?.userId
    const organizationId = c.get('auth')?.organizationId
    logger.info('request.completed', {
      status: c.res.status,
      durationMs: Date.now() - startedAt,
      ...(userId ? { userId } : {}),
      ...(organizationId ? { organizationId } : {}),
    })
  }
}

export function getRequestLogger(c: { get(key: 'logger'): Logger | undefined }): Logger {
  return c.get('logger') ?? createLogger('info', { note: 'logger-missing-fallback' })
}
