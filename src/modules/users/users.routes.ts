/**
 * Users routes (OpenAPI). Demonstrates the full module pattern:
 * validation -> thin handler -> service -> repository, plus pagination and
 * role-based authorization.
 */
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import type { Context } from 'hono'
import type { HonoEnv } from '../../app/types'
import { getConfig } from '../../config/env'
import { createDb } from '../../db'
import {
  errorEnvelopeSchema,
  paginationMetaSchema,
  standardValidationHook,
  successEnvelope,
} from '../../lib/openapi'
import { ok, okPaginated } from '../../lib/response'
import { requireAuth, requireRole } from '../../middleware/auth.middleware'
import { RATE_LIMITS, rateLimit } from '../../middleware/rate-limit.middleware'
import { publicUserSchema } from '../auth/auth.schema'
import { listUsersQuery, updateUserSchema, userIdParam } from './users.schema'
import { UsersService } from './users.service'

function service(c: Context<HonoEnv>): UsersService {
  return new UsersService(createDb(getConfig(c.env).DB))
}

export const usersRoutes = new OpenAPIHono<HonoEnv>({ defaultHook: standardValidationHook })

// All user routes require authentication.
usersRoutes.use('*', requireAuth())

// --- GET /users (admin) --------------------------------------------------------
usersRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/',
    tags: ['Users'],
    summary: 'List users with offset pagination (admin only)',
    middleware: [requireRole('admin')],
    request: { query: listUsersQuery },
    responses: {
      200: {
        description: 'Paginated users',
        content: {
          'application/json': {
            schema: successEnvelope(z.array(publicUserSchema)).extend({
              pagination: paginationMetaSchema,
            }),
          },
        },
      },
      403: {
        description: 'Insufficient permissions',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
    },
  }),
  async (c) => {
    const { page, limit } = c.req.valid('query')
    const result = await service(c).list(page, limit)
    return c.json(
      okPaginated(result.items, {
        page,
        limit,
        total: result.total,
        totalPages: result.totalPages,
      }),
      200,
    )
  },
)

// --- GET /users/{id} --------------------------------------------------------------
usersRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/{id}',
    tags: ['Users'],
    summary: 'Fetch a user by id',
    request: { params: userIdParam },
    responses: {
      200: {
        description: 'User found',
        content: { 'application/json': { schema: successEnvelope(publicUserSchema) } },
      },
      404: {
        description: 'User not found',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param')
    const user = await service(c).getById(id)
    return c.json(ok(user), 200)
  },
)

// --- PATCH /users/{id} ---------------------------------------------------------------
usersRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/{id}',
    tags: ['Users'],
    summary: 'Update a user (self for name; admin for roles/others)',
    middleware: [rateLimit('authenticated', RATE_LIMITS.authenticatedPerMinute)],
    request: {
      params: userIdParam,
      body: { content: { 'application/json': { schema: updateUserSchema } }, required: true },
    },
    responses: {
      200: {
        description: 'Updated user',
        content: { 'application/json': { schema: successEnvelope(publicUserSchema) } },
      },
      403: {
        description: 'Insufficient permissions',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
      404: {
        description: 'User not found',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
    },
  }),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable')
    const params = c.req.valid('param')
    const body = c.req.valid('json')
    const user = await service(c).update(auth.userId, params.id, body, auth.platformRole)
    return c.json(ok(user), 200)
  },
)

// --- Cursor pagination example ---------------------------------------------------------
// Demonstrates the preferred cursor style for large datasets:
//   GET /users?cursor=<opaque>&limit=20
usersRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/feed',
    tags: ['Users'],
    summary: 'Cursor-paginated user feed (admin only)',
    middleware: [requireRole('admin')],
    request: {
      query: z.object({
        cursor: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
      }),
    },
    responses: {
      200: {
        description: 'Cursor page',
        content: {
          'application/json': {
            schema: successEnvelope(z.array(publicUserSchema)).extend({
              pagination: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
            }),
          },
        },
      },
    },
  }),
  async (c) => {
    const { cursor, limit } = c.req.valid('query')
    const result = await service(c).listCursor(limit, cursor)
    return c.json(
      {
        success: true as const,
        data: result.items,
        pagination: { nextCursor: result.nextCursor, hasMore: result.hasMore },
      },
      200,
    )
  },
)
