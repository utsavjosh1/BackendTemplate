/**
 * Authentication & authorization middleware.
 *
 * Supported credentials (in order):
 * 1. `Authorization: Bearer <jwt>` — short-lived access token
 * 2. `Authorization: Bearer nb_live_/nb_test_...` — API key (hashed lookup)
 *
 * Authorization info is ALWAYS resolved server-side from the database —
 * roles/scopes in a client payload are never trusted.
 */
import type { MiddlewareHandler } from 'hono'
import type { AuthContext, HonoEnv } from '../app/types'
import type { Database } from '../db'
import { createDb } from '../db'
import { parseApiKey } from '../lib/api-keys'
import { sha256Hex, verifyJwt } from '../lib/crypto'
import { ApiKeysRepository } from '../modules/auth/api-keys.repository'
import { UsersRepository } from '../repositories/users.repository'
import { AuthenticationError, AuthorizationError } from '../utils/errors'

export function requireAuth(): MiddlewareHandler<HonoEnv> {
  return async function auth(c, next) {
    const context = await resolveAuth(c)
    if (!context) throw new AuthenticationError()
    c.set('auth', context)
    await next()
  }
}

export function optionalAuth(): MiddlewareHandler<HonoEnv> {
  return async function optional(c, next) {
    const context = await resolveAuth(c)
    if (context) c.set('auth', context)
    await next()
  }
}

/** Platform-level role gate. */
export function requireRole(...roles: Array<'user' | 'admin'>): MiddlewareHandler<HonoEnv> {
  return async function role(c, next) {
    const auth = c.get('auth')
    if (!auth) throw new AuthenticationError()
    if (!roles.includes(auth.platformRole)) throw new AuthorizationError()
    await next()
  }
}

/**
 * Scope/permission gate. API keys must carry the required scope; JWT sessions
 * act with the user's full permissions.
 */
export function requirePermission(scope: string): MiddlewareHandler<HonoEnv> {
  return async function permission(c, next) {
    const auth = c.get('auth')
    if (!auth) throw new AuthenticationError()
    if (auth.viaApiKey && !(auth.scopes ?? []).includes(scope)) {
      throw new AuthorizationError(`Missing required scope: ${scope}`)
    }
    await next()
  }
}

async function resolveAuth(
  c: Parameters<MiddlewareHandler<HonoEnv>>[0],
): Promise<AuthContext | null> {
  const header = c.req.header('Authorization')
  if (!header) return null
  const [scheme, credential] = header.split(' ')
  if ((scheme ?? '').toLowerCase() !== 'bearer' || !credential) {
    throw new AuthenticationError('Invalid Authorization header format')
  }

  const config = c.get('config')
  const db = createDb(config.DB)

  // API key?
  if (parseApiKey(credential)) {
    return resolveApiKeyAuth(db, credential, (promise) => {
      try {
        c.executionCtx.waitUntil(promise)
      } catch {
        // No ExecutionContext available (tests/direct invocation) — just await.
        void promise
      }
    })
  }

  // JWT access token
  const claims = await verifyJwt(credential, config.JWT_SECRET)
  if (claims?.typ !== 'access') return null

  const user = await new UsersRepository(db).findById(claims.sub)
  if (!user) return null

  return {
    userId: user.id,
    email: user.email,
    platformRole: user.role,
    viaApiKey: false,
  }
}

async function resolveApiKeyAuth(
  db: Database,
  rawKey: string,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<AuthContext | null> {
  const keyHash = await sha256Hex(rawKey)
  const apiKeys = new ApiKeysRepository(db)

  const apiKeyRow = await apiKeys.findActiveByKeyHash(keyHash)
  if (!apiKeyRow) return null

  const apiKeyUser = await new UsersRepository(db).findById(apiKeyRow.userId)
  if (!apiKeyUser) return null

  // Fire-and-forget last-used update; never blocks the request path.
  waitUntil(apiKeys.touchLastUsed(apiKeyRow.id))

  return {
    userId: apiKeyUser.id,
    email: apiKeyUser.email,
    platformRole: apiKeyUser.role,
    organizationId: apiKeyRow.organizationId ?? undefined,
    scopes: apiKeyRow.scopes,
    viaApiKey: true,
  }
}
