/** Application-wide constants. Centralized so limits are auditable in one place. */

export const API_PREFIX = '/api'

export const AUTH = {
  ACCESS_TOKEN_TTL_SECONDS: 15 * 60, // 15 minutes
  REFRESH_TOKEN_TTL_SECONDS: 30 * 24 * 60 * 60, // 30 days
  PASSWORD_MIN_LENGTH: 10,
} as const

export const RATE_LIMITS = {
  authPerMinute: { limit: 10, windowSeconds: 60 },
  publicPerMinute: { limit: 100, windowSeconds: 60 },
  authenticatedPerMinute: { limit: 1000, windowSeconds: 60 },
} as const

export const SECURITY = {
  MAX_BODY_BYTES: 1024 * 1024, // 1 MB request body cap
  WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS: 5 * 60, // replay protection window
} as const

export const UPLOADS = {
  MAX_FILE_BYTES: 25 * 1024 * 1024, // 25 MB direct-to-worker upload ceiling
  ALLOWED_CONTENT_TYPES: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
  ] as readonly string[],
  PRESIGNED_URL_TTL_SECONDS: 15 * 60,
} as const

export const CACHE_TTL = {
  USER_BY_ID_SECONDS: 5 * 60,
  FEATURE_FLAGS_SECONDS: 60,
  IDEMPOTENCY_RECORD_SECONDS: 24 * 60 * 60,
} as const
