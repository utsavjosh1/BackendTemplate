/**
 * Rate limiting via a KV fixed window.
 *
 * Tradeoff (documented deliberately): KV is eventually consistent, so under
 * heavy concurrent load the counter can slightly exceed the configured limit.
 * This is acceptable for abuse protection. If you need *strongly consistent*
 * limits (billing, hard quotas), replace `RateLimiter` with a Durable Object
 * implementation — the middleware interface stays identical.
 *
 * Identity resolution order: authenticated user/org -> API key -> IP.
 */
import type { MiddlewareHandler } from 'hono'
import type { HonoEnv } from '../app/types'
import { RATE_LIMITS } from '../config/constants'
import type { AppConfig } from '../config/env'
import { RateLimitError } from '../utils/errors'

export interface RateLimitRule {
  limit: number
  windowSeconds: number
}

interface WindowState {
  count: number
}

export interface RateLimiter {
  hit(
    key: string,
    rule: RateLimitRule,
  ): Promise<{ allowed: boolean; remaining: number; resetSeconds: number }>
}

export class KvRateLimiter implements RateLimiter {
  constructor(private readonly kv: KVNamespace) {}

  async hit(
    key: string,
    rule: RateLimitRule,
  ): Promise<{ allowed: boolean; remaining: number; resetSeconds: number }> {
    const windowStart = Math.floor(Date.now() / 1000 / rule.windowSeconds)
    const kvKey = `rl:${key}:${windowStart}`
    const resetSeconds = rule.windowSeconds - (Math.floor(Date.now() / 1000) % rule.windowSeconds)

    const raw = await this.kv.get(kvKey)
    const current: WindowState = raw ? (JSON.parse(raw) as WindowState) : { count: 0 }
    const count = current.count + 1

    // TTL slightly beyond the window so stale windows self-clean.
    await this.kv.put(kvKey, JSON.stringify({ count }), {
      expirationTtl: Math.max(60, rule.windowSeconds + 30),
    })

    return {
      allowed: count <= rule.limit,
      remaining: Math.max(0, rule.limit - count),
      resetSeconds,
    }
  }
}

function resolveIdentity(c: Parameters<MiddlewareHandler<HonoEnv>>[0]): string | null {
  const auth = c.get('auth')
  if (auth) return `user:${auth.userId}`
  const ip =
    c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For')?.split(',')[0]?.trim()
  if (!ip) return null
  return `ip:${ip}`
}

/**
 * Factory: create a limiter bound to a named bucket + rule.
 * Usage in routes: `rateLimit('auth', RATE_LIMITS.authPerMinute)`
 */
export function rateLimit(bucket: string, rule: RateLimitRule): MiddlewareHandler<HonoEnv> {
  return async function rateLimitMiddleware(c, next) {
    const config: AppConfig = c.get('config')
    const identity = resolveIdentity(c)
    if (!identity) {
      // No identity and no IP available — fail open rather than blocking everyone.
      await next()
      return
    }
    const limiter = new KvRateLimiter(config.CACHE)
    const result = await limiter.hit(`${bucket}:${identity}`, rule)
    c.header('X-RateLimit-Limit', String(rule.limit))
    c.header('X-RateLimit-Remaining', String(result.remaining))
    c.header('X-RateLimit-Reset', String(Math.floor(Date.now() / 1000) + result.resetSeconds))
    if (!result.allowed) {
      throw new RateLimitError(result.resetSeconds)
    }
    await next()
  }
}

export { RATE_LIMITS }
