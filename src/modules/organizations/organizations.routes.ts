import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import type { Context } from 'hono'
import type { HonoEnv } from '../../app/types'
import { getConfig } from '../../config/env'
import { createDb } from '../../db'
import { errorEnvelopeSchema, standardValidationHook, successEnvelope } from '../../lib/openapi'
import { ok } from '../../lib/response'
import { requireAuth } from '../../middleware/auth.middleware'
import { OrganizationsService, type OrgRole } from './organizations.service'

const orgViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  createdAt: z.number().int(),
})

const createOrgSchema = z.object({ name: z.string().min(2).max(100).trim() })

const addMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(['admin', 'member']).default('member'),
})

function serviceFactory(c: Context<HonoEnv>): OrganizationsService {
  return new OrganizationsService(createDb(getConfig(c.env).DB))
}

export const organizationsRoutes = new OpenAPIHono<HonoEnv>({ defaultHook: standardValidationHook })
organizationsRoutes.use('*', requireAuth())

const authError = {
  401: {
    description: 'Not authenticated',
    content: { 'application/json': { schema: errorEnvelopeSchema } },
  },
} as const

organizationsRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/',
    tags: ['Organizations'],
    summary: 'Create an organization (creator becomes owner)',
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: createOrgSchema } }, required: true },
    },
    responses: {
      201: {
        description: 'Organization created',
        content: { 'application/json': { schema: successEnvelope(orgViewSchema) } },
      },
      ...authError,
    },
  }),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable')
    const body = c.req.valid('json')
    const org = await serviceFactory(c).create(auth.userId, body)
    return c.json(ok(org), 201)
  },
)

organizationsRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/',
    tags: ['Organizations'],
    summary: 'List organizations the caller belongs to',
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'Memberships with role',
        content: {
          'application/json': {
            schema: successEnvelope(
              z.array(orgViewSchema.extend({ role: z.enum(['owner', 'admin', 'member']) })),
            ),
          },
        },
      },
      ...authError,
    },
  }),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable')
    const memberships: Array<{
      id: string
      name: string
      slug: string
      createdAt: number
      role: OrgRole
    }> = await serviceFactory(c).listForUser(auth.userId)
    return c.json(ok(memberships), 200)
  },
)

organizationsRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/{id}/members',
    tags: ['Organizations'],
    summary: 'Add a member by email (org admin or owner)',
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) }),
      body: { content: { 'application/json': { schema: addMemberSchema } }, required: true },
    },
    responses: {
      204: { description: 'Member added' },
      403: {
        description: 'Insufficient organization role',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
      404: {
        description: 'Organization or user not found',
        content: { 'application/json': { schema: errorEnvelopeSchema } },
      },
      ...authError,
    },
  }),
  async (c) => {
    const auth = c.get('auth')
    if (!auth) throw new Error('unreachable')
    const params = c.req.valid('param')
    const body = c.req.valid('json')
    await serviceFactory(c).addMember(auth.userId, params.id, body.email, body.role)
    return c.body(null, 204)
  },
)
