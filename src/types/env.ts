/** Typed Cloudflare bindings. Kept in sync with wrangler.toml (same names in every environment). */
import type { QueueMessage } from '../jobs/types'

export type AppEnvironment = 'development' | 'staging' | 'production'

export interface Env {
  // Bindings
  DB: D1Database
  CACHE: KVNamespace
  BUCKET: R2Bucket
  JOB_QUEUE: Queue<QueueMessage>

  // Vars
  ENVIRONMENT: AppEnvironment
  LOG_LEVEL: string
  ALLOWED_ORIGINS: string

  // Secrets (wrangler secret put)
  JWT_SECRET: string
  TURNSTILE_SECRET_KEY?: string

  // Test-only override hook (never set in wrangler.toml)
  EMAIL_PROVIDER?: EmailProviderName
}

export type EmailProviderName = 'console' | 'resend'
