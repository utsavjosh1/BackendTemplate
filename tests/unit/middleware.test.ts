import { describe, expect, test } from 'bun:test'
import { envSchema } from '../../src/config/env'
import { hmacSignHex } from '../../src/lib/crypto'
import { createLogger, parseLogLevel } from '../../src/lib/logger'
import { KvRateLimiter } from '../../src/middleware/rate-limit.middleware'
import { WebhookVerifier } from '../../src/modules/webhooks/webhook.verifier'

describe('rate limiter (KV fixed window)', () => {
  test('allows up to the limit then rejects', async () => {
    const kv = new Map<string, string>()
    const limiter = new KvRateLimiter({
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: string) => {
        kv.set(k, v)
      },
    } as never)
    const rule = { limit: 3, windowSeconds: 60 }

    expect((await limiter.hit('ip:1.2.3.4', rule)).allowed).toBe(true)
    expect((await limiter.hit('ip:1.2.3.4', rule)).allowed).toBe(true)
    const third = await limiter.hit('ip:1.2.3.4', rule)
    expect(third.allowed).toBe(true)
    expect(third.remaining).toBe(0)

    const fourth = await limiter.hit('ip:1.2.3.4', rule)
    expect(fourth.allowed).toBe(false)

    // Different identity has its own bucket.
    expect((await limiter.hit('ip:5.6.7.8', rule)).allowed).toBe(true)
  })
})

describe('webhook verifier', () => {
  const config = { secret: 'whsec_test', scheme: 'sha256=', toleranceSeconds: 300 }

  test('accepts a fresh, correctly signed payload', async () => {
    const verifier = new WebhookVerifier({ ...config })
    const timestamp = String(Math.floor(Date.now() / 1000))
    const body = JSON.stringify({ id: 'evt_1', type: 'paid' })
    const signature = `sha256=${await hmacSignHex(config.secret, `${timestamp}.${body}`)}`
    await expect(verifier.verify(body, { signature, timestamp })).resolves.toBeUndefined()
  })

  test('rejects bad signatures', async () => {
    const verifier = new WebhookVerifier({ ...config })
    const timestamp = String(Math.floor(Date.now() / 1000))
    await expect(
      verifier.verify('{}', { signature: 'sha256=deadbeef', timestamp }),
    ).rejects.toMatchObject({ code: 'AUTHENTICATION_ERROR' })
  })

  test('rejects stale timestamps (replay protection)', async () => {
    const verifier = new WebhookVerifier({ ...config })
    const staleTimestamp = String(Math.floor(Date.now() / 1000) - 3600)
    const body = '{}'
    const signature = `sha256=${await hmacSignHex(config.secret, `${staleTimestamp}.${body}`)}`
    await expect(
      verifier.verify(body, { signature, timestamp: staleTimestamp }),
    ).rejects.toMatchObject({
      code: 'AUTHENTICATION_ERROR',
    })
  })

  test('rejects missing headers and unsupported schemes', async () => {
    const verifier = new WebhookVerifier({ ...config })
    await expect(verifier.verify('{}', {})).rejects.toMatchObject({ code: 'AUTHENTICATION_ERROR' })
    await expect(
      verifier.verify('{}', { signature: 'v1=abc', timestamp: '1' }),
    ).rejects.toBeInstanceOf(Error)
  })
})

describe('logger', () => {
  test('redacts sensitive fields recursively', () => {
    const logger = createLogger('info')
    // write() is private; exercise via public method capturing console output
    const lines: unknown[][] = []
    const original = console.log
    console.log = (...args: unknown[]) => lines.push(args)
    try {
      logger.info('test.event', {
        password: 'hunter2',
        nested: { authorization: 'Bearer x', apiKey: 'nb_live_secret' },
        safe: 'value',
      } as never)
    } finally {
      console.log = original
    }
    const output = JSON.parse(lines[0]?.[0] as string) as Record<string, unknown>
    expect(output.password).toBe('[REDACTED]')
    const nested = output.nested as Record<string, unknown>
    expect(nested.authorization).toBe('[REDACTED]')
    expect(nested.apiKey).toBe('[REDACTED]')
    expect(output.safe).toBe('value')
    expect(output.level).toBe('info')
  })

  test('parseLogLevel falls back safely on junk', () => {
    expect(parseLogLevel('debug')).toBe('debug')
    expect(parseLogLevel('garbage')).toBe('info')
  })
})

describe('env schema', () => {
  const validBindings = {
    DB: {},
    CACHE: {},
    BUCKET: {},
    JOB_QUEUE: {},
    ENVIRONMENT: 'production',
    LOG_LEVEL: 'info',
    ALLOWED_ORIGINS: '',
    JWT_SECRET: 'x'.repeat(32),
  }

  test('valid config passes', () => {
    expect(envSchema.safeParse(validBindings).success).toBe(true)
  })

  test('missing or short JWT_SECRET fails with a clear issue', () => {
    const result = envSchema.safeParse({ ...validBindings, JWT_SECRET: 'short' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('at least 32 characters')
    }
  })

  test('invalid environment name fails', () => {
    expect(envSchema.safeParse({ ...validBindings, ENVIRONMENT: 'local' }).success).toBe(false)
  })
})
