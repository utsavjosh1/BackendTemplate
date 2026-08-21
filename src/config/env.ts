/**
 * Environment validation. Fails early (per isolate) if critical configuration
 * is missing or malformed — an API that boots with a broken config is worse
 * than one that refuses requests.
 *
 * Validation runs once per isolate and is memoized; Workers re-invoke this on
 * deploy/config change, so secret rotation takes effect without manual busting.
 */
import { z } from 'zod'
import { InternalServerError } from '../utils/errors'

export const envSchema = z.object({
  DB: z.custom<D1Database>((v) => v !== undefined && v !== null, 'D1 binding DB is required'),
  CACHE: z.custom<KVNamespace>(
    (v) => v !== undefined && v !== null,
    'KV binding CACHE is required',
  ),
  BUCKET: z.custom<R2Bucket>((v) => v !== undefined && v !== null, 'R2 binding BUCKET is required'),
  JOB_QUEUE: z.custom<Queue>(
    (v) => v !== undefined && v !== null,
    'Queue binding JOB_QUEUE is required',
  ),

  ENVIRONMENT: z.enum(['development', 'staging', 'production']),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  ALLOWED_ORIGINS: z.string().default(''),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  TURNSTILE_SECRET_KEY: z.string().optional(),

  EMAIL_PROVIDER: z.enum(['console', 'resend']).optional(),
})

export type AppConfig = z.infer<typeof envSchema>

let cachedConfig: WeakMap<object, AppConfig> | null = null

/**
 * Validate and memoize the environment for the lifetime of the current
 * `env` object (Workers pass a fresh object per deployment).
 */
export function getConfig(env: unknown): AppConfig {
  if (!(typeof env === 'object' && env !== null)) {
    throw new InternalServerError('Missing runtime environment bindings')
  }
  cachedConfig ??= new WeakMap()
  const existing = cachedConfig.get(env)
  if (existing) return existing

  const parsed = envSchema.safeParse(env)
  if (!parsed.success) {
    // Fail loudly but safely: never log secret values, only paths.
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    console.error(
      JSON.stringify({ level: 'error', message: 'Invalid environment configuration', issues }),
    )
    throw new InternalServerError('Service misconfigured')
  }
  cachedConfig.set(env, parsed.data)
  return parsed.data
}
