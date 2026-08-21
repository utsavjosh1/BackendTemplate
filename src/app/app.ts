/**
 * Application bootstrap: middleware chain + route mounting.
 *
 * Request lifecycle (order matters):
 *   env validation -> request id -> security headers -> CORS -> logging
 *     -> rate limiting -> auth -> validation -> controller -> service -> repository
 *
 * Any error thrown at any stage is funneled into the global error handler.
 */
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { getConfig } from '../config/env'
import { errorMiddleware } from '../middleware/error.middleware'
import { getRequestLogger, loggingMiddleware } from '../middleware/logging.middleware'
import { RATE_LIMITS, rateLimit } from '../middleware/rate-limit.middleware'
import { requestIdMiddleware } from '../middleware/request-id.middleware'
import {
  requestBodyLimitMiddleware,
  securityHeadersMiddleware,
} from '../middleware/security.middleware'
import { healthRoutes } from '../modules/health/health.routes'
import { apiV1, openApiInfo, webhooks } from './router'
import type { HonoEnv } from './types'

export function createApp(): Hono<HonoEnv> {
  const app = new Hono<HonoEnv>()

  // 1. Validate env bindings once per request; fail fast if misconfigured.
  app.use(async (c, next) => {
    const config = getConfig(c.env)
    c.set('config', config)
    await next()
  })

  // 2. Correlation id for every request/response/log line.
  app.use(requestIdMiddleware())

  // 3. Security headers + request size guard.
  app.use(securityHeadersMiddleware())
  app.use(requestBodyLimitMiddleware())

  // 4. CORS — explicit allowlist from configuration; never wildcard in production.
  app.use('*', async (c, next) => {
    const config = c.get('config')
    const origins = config.ALLOWED_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0)
    return cors({
      origin: (requestOrigin) => (origins.includes(requestOrigin) ? requestOrigin : undefined),
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
      maxAge: 86400,
    })(c, next)
  })

  // 5. Structured access logs with request correlation.
  app.use(loggingMiddleware())

  // 6. Global default rate limit (auth routes add a tighter bucket themselves).
  app.use(rateLimit('public', RATE_LIMITS.publicPerMinute))

  // Routes -------------------------------------------------------------------
  app.route('/', healthRoutes)
  app.route('/api/v1', apiV1)
  app.route('/webhooks', webhooks)

  // OpenAPI document generated from the actual route definitions --------------
  apiV1.doc('/openapi.json', {
    ...openApiInfo,
    servers: [{ url: '/' }],
  })

  app.get('/openapi.json', (c) => c.redirect('/api/v1/openapi.json'))
  app.get('/docs', (c) => c.html(renderScalarHtml(new URL(c.req.url).origin)))

  // Fallbacks -----------------------------------------------------------------
  app.notFound((c) =>
    c.json(
      {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Route not found',
          requestId: c.get('requestId') ?? '',
        },
      },
      404,
    ),
  )
  app.onError(errorMiddleware())

  return app
}

function renderScalarHtml(origin: string): string {
  return `<!doctype html>
<html>
  <head><title>API Docs</title></head>
  <body>
    <script id="api-reference" data-url="${origin}/api/v1/openapi.json"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>`
}

export { getRequestLogger }
