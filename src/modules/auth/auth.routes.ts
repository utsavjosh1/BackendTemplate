/**
 * Auth routes with OpenAPI definitions.
 *
 * Layering note: with @hono/zod-openapi, validation and response typing live in
 * the route definition itself, so handlers here are deliberately thin (parse ->
 * call service -> wrap payload). Business logic lives in AuthService; SQL lives
 * in repositories. The old "controller" layer folded into these 5-line handlers
 * rather than adding an extra pass-through file.
 */
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import type { Context } from 'hono'
import type { HonoEnv } from '../../app/types'
import { getConfig } from '../../config/env'
import { createDb } from '../../db'
import { errorEnvelopeSchema, standardValidationHook, successEnvelope } from '../../lib/openapi'
import { ok } from '../../lib/response'
import { requireAuth } from '../../middleware/auth.middleware'
import { RATE_LIMITS, rateLimit } from '../../middleware/rate-limit.middleware'
import {
  createApiKeySchema,
  loginSchema,
  logoutSchema,
  publicUserSchema,
  refreshSchema,
  registerSchema,
} from './auth.schema'
import { AuthService } from './auth.service'

const tokenPairResponse = successEnvelope(
  publicUserSchema.extend({
    accessToken: z.string(),
    refreshToken: z.string(),
    expiresIn: z.number().int(),
  }),
)

function service(c: Context<HonoEnv>): AuthService {
  const config = getConfig(c.env)
  return new AuthService(createDb(config.DB), config.JWT_SECRET)
}

function authMeta(c: Context<HonoEnv>) {
  return { userAgent: c.req.header('User-Agent') }
}

export const authRoutes = new OpenAPIHono<HonoEnv>({ defaultHook: standardValidationHook })

// --- POST /register ----------------------------------------------------------
authRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/register',
    tags: ['Auth'],
    summary: 'Create an account',
    middleware: [rateLimit('auth', RATE_LIMITS.authPerMinute)],
    request: {
      body: { content: { 'application/json': { schema: registerSchema } }, required: true },
    },
    responses: {
      201: {
        description: 'Account created; token pair returned',
        content: { 'application/json': { schema: tokenPairResponse } },
      },
      409: {
        description: 'Email already registered',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
      429: {
        description: 'Rate limited',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
    },
  }),
  async (c) => {
    const input = c.req.valid('json')
    const { user, tokens } = await service(c).register(input, authMeta(c))
    return c.json(
      ok({
        ...tokens,
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      }),
      201,
    )
  },
)

// --- POST /login ---------------------------------------------------------------
authRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/login',
    tags: ['Auth'],
    summary: 'Exchange credentials for a token pair',
    middleware: [rateLimit('auth', RATE_LIMITS.authPerMinute)],
    request: { body: { content: { 'application/json': { schema: loginSchema } }, required: true } },
    responses: {
      200: {
        description: 'Authenticated',
        content: { 'application/json': { schema: tokenPairResponse } },
      },
      401: {
        description: 'Invalid credentials',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
      429: {
        description: 'Rate limited',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
    },
  }),
  async (c) => {
    const input = c.req.valid('json')
    const { user, tokens } = await service(c).login(input, authMeta(c))
    return c.json(
      ok({
        ...tokens,
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      }),
      200,
    )
  },
)

// --- POST /refresh --------------------------------------------------------------
authRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/refresh',
    tags: ['Auth'],
    summary: 'Rotate a refresh token into a new token pair',
    request: {
      body: { content: { 'application/json': { schema: refreshSchema } }, required: true },
    },
    responses: {
      200: {
        description: 'New token pair issued',
        content: { 'application/json': { schema: tokenPairResponse } },
      },
      401: {
        description: 'Invalid or expired refresh token',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
    },
  }),
  async (c) => {
    const { refreshToken } = c.req.valid('json')
    const { user, tokens } = await service(c).refresh(refreshToken)
    return c.json(
      ok({
        ...tokens,
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      }),
      200,
    )
  },
)

// --- POST /logout -----------------------------------------------------------------
authRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/logout',
    tags: ['Auth'],
    summary: 'Revoke a refresh token session',
    request: {
      body: { content: { 'application/json': { schema: logoutSchema } }, required: true },
    },
    responses: {
      200: {
        description: 'Session revoked (idempotent)',
        content: { 'application/json': { schema: successEnvelope(z.null()) } },
      },
    },
  }),
  async (c) => {
    const { refreshToken } = c.req.valid('json')
    await service(c).logout(refreshToken)
    return c.json(ok(null), 200)
  },
)

// --- GET /me -----------------------------------------------------------------------
authRoutes.use('/me', requireAuth())
authRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/me',
    tags: ['Auth'],
    summary: 'Return the authenticated identity',
    request: {},
    responses: {
      200: {
        description: 'Authenticated identity',
        content: {
          'application/json': { schema: successEnvelope(z.record(z.string(), z.unknown())) },
        },
      },
      401: {
        description: 'Not authenticated',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
    },
  }),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable: requireAuth guards this route')
    return c.json(
      ok({
        id: auth.userId,
        email: auth.email ?? null,
        role: auth.platformRole,
        ...(auth.organizationId ? { organizationId: auth.organizationId } : {}),
        ...(auth.viaApiKey ? { viaApiKey: true as const, scopes: auth.scopes ?? [] } : {}),
      }),
      200,
    )
  },
)

// --- API keys ------------------------------------------------------------------------
const apiKeyViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  environment: z.enum(['live', 'test']),
  scopes: z.array(z.string()),
  keyPrefix: z.string(),
  createdAt: z.number().int(),
  expiresAt: z.number().int().nullable(),
})

authRoutes.use('/keys/*', requireAuth())

authRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/keys',
    tags: ['API Keys'],
    summary: 'Create an API key (secret is shown exactly once)',
    request: {
      body: { content: { 'application/json': { schema: createApiKeySchema } }, required: true },
    },
    responses: {
      201: {
        description: 'Created',
        content: {
          'application/json': {
            schema: successEnvelope(z.object({ key: apiKeyViewSchema, secret: z.string() })),
          },
        },
      },
    },
  }),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable')
    const body = c.req.valid('json')
    const { key, secret } = await service(c).createApiKey({
      userId: auth.userId,
      organizationId: auth.organizationId,
      ...body,
    })
    return c.json(ok({ key, secret }), 201)
  },
)

authRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/keys',
    tags: ['API Keys'],
    summary: "List the caller's API keys (metadata only — secrets are never retrievable)",
    request: {},
    responses: {
      200: {
        description: 'Keys',
        content: { 'application/json': { schema: successEnvelope(z.array(apiKeyViewSchema)) } },
      },
    },
  }),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable')
    const keys = await service(c).listApiKeys(auth.userId)
    return c.json(ok(keys), 200)
  },
)
