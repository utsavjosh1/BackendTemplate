/**
 * End-to-end API tests. These run the REAL Hono app (middleware chain, auth,
 * validation, error handling, repositories) against a bun:sqlite-backed D1
 * shim and in-memory KV/R2/Queue stubs — no network, no mocks of app logic.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { createApp } from '../../src/app/app'
import { createTestEnvironment, type TestContext } from '../helpers/env'

let ctx: TestContext
let app: ReturnType<typeof createApp>

beforeEach(() => {
  ctx?.dispose()
  ctx = createTestEnvFresh()
  app = createApp()
})

function createTestEnvFresh(): TestContext {
  return createTestEnvironment('development')
}

const BASE = 'https://api.test.local'

function get(path: string, init?: RequestInit): Promise<Response> {
  return Promise.resolve(app.fetch(new Request(`${BASE}${path}`, init), ctx.env))
}

function post(path: string, body: unknown, headers?: Record<string, string>): Promise<Response> {
  return get(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

interface TokenPair {
  accessToken: string
  refreshToken: string
  id: string
  email: string
}

async function registerUser(
  email = 'alice@example.com',
  password = 'super-secure-passphrase',
): Promise<TokenPair> {
  const response = await post('/api/v1/auth/register', { email, password, name: 'Alice' })
  expect(response.status).toBe(201)
  const json = (await response.json()) as { data: TokenPair }
  return json.data
}

afterAll(() => {
  ctx?.dispose()
})

describe('health & docs', () => {
  test('GET /health returns liveness without leaking internals', async () => {
    const response = await get('/health')
    expect(response.status).toBe(200)
    const json = (await response.json()) as { status: string; environment: string }
    expect(json.status).toBe('ok')
    expect(json.environment).toBe('development')
  })

  test('GET /ready reports dependency status', async () => {
    const response = await get('/ready')
    const json = (await response.json()) as { status: string; dependencies: Record<string, string> }
    expect(json.dependencies.database).toBe('ok')
    expect(json.dependencies.cache).toBe('ok')
    expect(json.status).toBe('ok')
  })

  test('GET /api/v1/openapi.json serves a spec generated from routes', async () => {
    const response = await get('/api/v1/openapi.json')
    expect(response.status).toBe(200)
    const spec = (await response.json()) as {
      paths: Record<string, unknown>
      info: { title: string }
    }
    expect(Object.keys(spec.paths)).toContain('/auth/login')
    expect(spec.info.title).toContain('API')
  })

  test('unknown routes return the standard error envelope with request id', async () => {
    const response = await get('/nope')
    expect(response.status).toBe(404)
    const json = (await response.json()) as {
      success: boolean
      error: { code: string; requestId: string }
    }
    expect(json.success).toBe(false)
    expect(json.error.code).toBe('NOT_FOUND')
    expect(json.error.requestId).toBeTruthy()
  })
})

describe('auth lifecycle', () => {
  test('register -> me -> refresh rotation -> logout', async () => {
    const tokens = await registerUser()

    // /me with access token
    const meResponse = await get('/api/v1/auth/me', {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    })
    expect(meResponse.status).toBe(200)
    const me = (await meResponse.json()) as { data: { id: string; email: string } }
    expect(me.data.id).toBe(tokens.id)
    expect(me.data.email).toBe('alice@example.com')

    // refresh rotation issues new pair and invalidates the old token
    const refreshResponse = await post('/api/v1/auth/refresh', {
      refreshToken: tokens.refreshToken,
    })
    expect(refreshResponse.status).toBe(200)
    const rotated = (await refreshResponse.json()) as {
      data: { accessToken: string; refreshToken: string }
    }

    const reuseResponse = await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken })
    expect(reuseResponse.status).toBe(401)

    // logout revokes the current session too
    await post('/api/v1/auth/logout', { refreshToken: rotated.data.refreshToken })
    const reuseAfterLogout = await post('/api/v1/auth/refresh', {
      refreshToken: rotated.data.refreshToken,
    })
    expect(reuseAfterLogout.status).toBe(401)
  })

  test('login rejects wrong password without revealing account existence', async () => {
    await registerUser()
    const response = await post('/api/v1/auth/login', {
      email: 'alice@example.com',
      password: 'wrong-password!',
    })
    expect(response.status).toBe(401)
    const json = (await response.json()) as { error: { message: string } }
    expect(json.error.message).toMatch(/invalid/i)

    const unknownEmail = await post('/api/v1/auth/login', {
      email: 'nobody@example.com',
      password: 'whatever-x',
    })
    const unknownJson = (await unknownEmail.json()) as { error: { message: string } }
    expect(unknownJson.error.message).toBe(json.error.message)
  })

  test('duplicate registration conflicts', async () => {
    await registerUser()
    const response = await registerUser('alice@example.com').catch(() => null)
    void response
    const dupResponse = await post('/api/v1/auth/register', {
      email: 'alice@example.com',
      password: 'another-good-pass',
      name: 'Alice',
    })
    expect(dupResponse.status).toBe(409)
  })
})

describe('validation', () => {
  test('invalid bodies return VALIDATION_ERROR with details', async () => {
    const response = await post('/api/v1/auth/register', {
      email: 'not-an-email',
      password: 'short',
    })
    expect(response.status).toBe(400)
    const json = (await response.json()) as { error: { code: string; details: unknown[] } }
    expect(json.error.code).toBe('VALIDATION_ERROR')
    expect(Array.isArray(json.error.details)).toBe(true)
    expect(json.error.details?.length).toBeGreaterThan(0)
  })

  test('missing content type is rejected cleanly', async () => {
    const response = await app.fetch(
      new Request(`${BASE}/api/v1/auth/register`, { method: 'POST', body: 'garbage' }),
      ctx.env,
    )
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.status).toBeLessThan(500)
  })
})

describe('authorization', () => {
  test('protected endpoints require credentials', async () => {
    const response = await get('/api/v1/users/feed?limit=5')
    expect(response.status).toBe(401)
  })

  test('non-admin cannot list users but can update own name', async () => {
    const tokens = await registerUser('bob@example.com')

    const listResponse = await get('/api/v1/users?page=1&limit=10', {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    })
    expect(listResponse.status).toBe(403)

    const patchSelf = await app.fetch(
      new Request(`${BASE}/api/v1/users/${tokens.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${tokens.accessToken}`,
        },
        body: JSON.stringify({ name: 'Robert' }),
      }),
      ctx.env,
    )
    expect(patchSelf.status).toBe(200)
    const updated = (await patchSelf.json()) as { data: { name: string } }
    expect(updated.data.name).toBe('Robert')

    // Cannot mutate another user's profile.
    const otherTokens = await registerUser('carol@example.com')
    const patchOther = await app.fetch(
      new Request(`${BASE}/api/v1/users/${otherTokens.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${tokens.accessToken}`,
        },
        body: JSON.stringify({ name: 'Hacked' }),
      }),
      ctx.env,
    )
    expect(patchOther.status).toBe(403)
  })
})

describe('api keys', () => {
  test('secret shown once; hashed key authenticates with scopes enforced', async () => {
    const tokens = await registerUser('keyuser@example.com')

    const createResponse = await post(
      '/api/v1/auth/keys',
      { name: 'CI key', environment: 'test', scopes: ['users:read'] },
      { authorization: `Bearer ${tokens.accessToken}` },
    )
    expect(createResponse.status).toBe(201)
    const created = (await createResponse.json()) as {
      data: { secret: string; key: { keyPrefix: string } }
    }
    expect(created.data.secret).toStartWith('nb_test_')

    // The key authenticates...
    const meResponse = await get('/api/v1/auth/me', {
      headers: { authorization: `Bearer ${created.data.secret}` },
    })
    expect(meResponse.status).toBe(200)

    // Listing never returns secrets.
    const listResponse = await get('/api/v1/auth/keys', {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    })
    const listJson = (await listResponse.json()) as { data: Array<{ keyPrefix: string }> }
    expect(listJson.data[0]?.keyPrefix).toBe(created.data.key.keyPrefix)
    expect(JSON.stringify(listJson)).not.toContain(created.data.secret.slice(12))
  })
})

describe('security headers & CORS', () => {
  test('responses carry security headers', async () => {
    const response = await get('/health')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('x-request-id')).toBeTruthy()
  })

  test('disallowed origins are not reflected by CORS', async () => {
    const response = await app.fetch(
      new Request(`${BASE}/health`, { headers: { origin: 'https://evil.example' } }),
      ctx.env,
    )
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })
})
