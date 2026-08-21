/**
 * Structured JSON logger designed for Cloudflare Workers.
 *
 * - One JSON object per line -> works with `wrangler tail` and log shippers
 *   (Better Stack, Axiom, Datadog all parse JSON lines).
 * - Sensitive keys are redacted recursively before output.
 * - Logger instances carry request context (requestId, userId, ...) so every
 *   log line inside a request is correlatable.
 *
 * To integrate Sentry/error tracking later, wrap `logger.error()` calls or add
 * a transport in `error.middleware.ts` — no call-site changes needed.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'refreshtoken',
  'accesstoken',
  'authorization',
  'apikey',
  'secret',
  'cookie',
  'signature',
])

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack }
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1))
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([k, v]) => [k, redact(v, depth + 1)]))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : redact(val, depth + 1)
    }
    return out
  }
  return value
}

export interface LogContext {
  requestId?: string
  userId?: string
  organizationId?: string
  method?: string
  path?: string
  [key: string]: unknown
}

export class Logger {
  constructor(
    private readonly minLevel: LogLevel,
    private readonly context: LogContext = {},
  ) {}

  child(extra: LogContext): Logger {
    return new Logger(this.minLevel, { ...this.context, ...extra })
  }

  debug(message: string, fields?: LogContext): void {
    this.write('debug', message, fields)
  }
  info(message: string, fields?: LogContext): void {
    this.write('info', message, fields)
  }
  warn(message: string, fields?: LogContext): void {
    this.write('warn', message, fields)
  }
  error(message: string, fields?: LogContext): void {
    this.write('error', message, fields)
  }

  private write(level: LogLevel, message: string, fields?: LogContext): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.minLevel]) return
    const contextFields = redact(fields ?? {}) as Record<string, unknown>
    const baseContext = redact(this.context) as Record<string, unknown>
    const entry: Record<string, unknown> = {
      level,
      time: new Date().toISOString(),
      message,
      ...baseContext,
      ...contextFields,
    }
    // Workers console.* maps to structured logs; JSON.stringify keeps it one line.
    const line = JSON.stringify(entry)
    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.log(line)
  }
}

export function createLogger(minLevel: LogLevel, context: LogContext = {}): Logger {
  return new Logger(minLevel, context)
}

/** Tolerant parse for env-provided levels; unknown values fall back safely. */
export function parseLogLevel(value: string, fallback: LogLevel = 'info'): LogLevel {
  return (LEVEL_WEIGHT as Record<string, number>)[value] !== undefined
    ? (value as LogLevel)
    : fallback
}
