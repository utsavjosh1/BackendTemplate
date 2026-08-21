/**
 * Router assembly. Versioned API mounts live here; middleware ordering lives
 * in app.ts. Adding /api/v2 later means creating a sibling router and mounting
 * it alongside — modules themselves stay version-agnostic.
 *
 * apiV1 is an OpenAPIHono so /openapi.json is generated from the actual route
 * definitions (no doc drift). Plain-Hono sub-apps (uploads, webhooks) mount
 * into it without participating in the spec.
 */
import { OpenAPIHono } from '@hono/zod-openapi'
import { standardValidationHook } from '../lib/openapi'
import { authRoutes } from '../modules/auth'
import { organizationsRoutes } from '../modules/organizations'
import { uploadsRoutes } from '../modules/uploads/uploads.routes'
import { usersRoutes } from '../modules/users'
import { webhookRoutes } from '../modules/webhooks/webhook.routes'
import type { HonoEnv } from './types'

export const apiV1 = new OpenAPIHono<HonoEnv>({ defaultHook: standardValidationHook })
apiV1.route('/auth', authRoutes)
apiV1.route('/users', usersRoutes)
apiV1.route('/organizations', organizationsRoutes)
apiV1.route('/uploads', uploadsRoutes)

// Provider-facing webhooks are versionless by convention.
export const webhooks = new OpenAPIHono<HonoEnv>({ defaultHook: standardValidationHook })
webhooks.route('/', webhookRoutes)

/** OpenAPI document metadata; paths/schemas come from the routes above. */
export const openApiInfo = {
  openapi: '3.0.1',
  info: {
    title: 'SaaS Starter API',
    version: '1.0.0',
    description: [
      'Production API.',
      '',
      'Authentication:',
      '- Bearer JWT access tokens (`POST /api/v1/auth/login`)',
      '- API keys: `Authorization: Bearer nb_live_...` / `nb_test_...`',
      '',
      'All responses use a consistent `{ success, data | error }` envelope.',
      'Rate-limited endpoints return X-RateLimit-* headers.',
    ].join('\n'),
    license: { name: 'UNLICENSED' },
  },
}
