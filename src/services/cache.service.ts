/**
 * KV-backed cache with explicit key/TTL/invalidation semantics.
 * Every entry defines its TTL at write time; invalidation is explicit delete.
 * KV is *eventually consistent* (up to ~60s propagation) — never use it when
 * read-after-write consistency matters; use D1 for that.
 */
import type { AppConfig } from '../config/env'
import { ExternalServiceError } from '../utils/errors'

const KEY_PREFIX = 'cache:v1:'

export class CacheService {
  constructor(
    private readonly kv: KVNamespace,
    private readonly config: AppConfig,
  ) {}

  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.kv.get(`${KEY_PREFIX}${key}`)
      return raw === null ? null : (JSON.parse(raw) as T)
    } catch {
      // A cache miss on malformed data must not break requests.
      return null
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.kv.put(`${KEY_PREFIX}${key}`, JSON.stringify(value), { expirationTtl: ttlSeconds })
    } catch (error) {
      if (this.config.ENVIRONMENT !== 'production')
        throw new ExternalServiceError('kv', { cause: error })
    }
  }

  async delete(...keys: string[]): Promise<void> {
    await Promise.all(keys.map((key) => this.kv.delete(`${KEY_PREFIX}${key}`)))
  }

  /** Cache-aside helper. */
  async remember<T>(key: string, ttlSeconds: number, producer: () => Promise<T>): Promise<T> {
    const cached = await this.get<T>(key)
    if (cached !== null) return cached
    const fresh = await producer()
    await this.set(key, fresh, ttlSeconds)
    return fresh
  }
}
