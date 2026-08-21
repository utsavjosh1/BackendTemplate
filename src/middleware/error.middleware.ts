import type { ErrorHandler } from 'hono'
import type { HonoEnv } from '../app/types'
import type { AppConfig } from '../config/env'
import { getConfig } from '../config/env'
import { createLogger } from '../lib/logger'
import { errorEnvelope } from '../lib/response'
import { AppError, type AppError as AppErrorType, toAppError } from '../utils/errors'

/**
 * Global error handler — the single place where thrown values become responses.
 *
 * 1. Logs the original error (full detail, server-side only)
 * 2. Attaches requestId
 * 3. Returns a safe response; internal errors never leak stack traces or
 *    driver messages in production.
 */
export function errorMiddleware(): ErrorHandler<HonoEnv> {
  return function onError(error, c) {
    const config = safeConfig(c.env)
    const appError = toAppError(error)
    const requestId = c.get('requestId') ?? 'unknown'

    const logger = createLogger(config.LOG_LEVEL, {
      requestId,
      method: c.req.method,
      path: c.req.path,
    })

    const fields = {
      errorCode: appError.code,
      status: appError.status,
      expose: appError.expose,
    }
    if (appError.expose) {
      logger.warn('request.failed', { ...fields, message: appError.message })
    } else {
      // Non-exposed errors: log full cause chain for debugging.
      logger.error('request.failed', {
        ...fields,
        name: appError.name,
        message: appError.message,
        stack: appError.stack,
        cause: appError.cause instanceof Error ? appError.cause.stack : appError.cause,
      })
    }

    if (
      appError instanceof AppError &&
      'retryAfterSeconds' in appError &&
      typeof appError.retryAfterSeconds === 'number'
    ) {
      c.header('Retry-After', String(appError.retryAfterSeconds))
    }

    // In non-production, include the cause message to speed up debugging.
    let clientMessage: string | undefined
    if (!appError.expose && config.ENVIRONMENT !== 'production') {
      const causeMessage = appError.cause instanceof Error ? appError.cause.message : undefined
      clientMessage = `Internal server error${causeMessage ? `: ${causeMessage}` : ''}`
    }
    const responseError: AppErrorType =
      clientMessage !== undefined ? Object.assign(appError, { message: clientMessage }) : appError

    return c.json(errorEnvelope(responseError, requestId), appError.status as 200)
  }
}

/** Errors can occur before env validation ran; degrade gracefully. */
function safeConfig(env: unknown): Pick<AppConfig, 'LOG_LEVEL' | 'ENVIRONMENT'> {
  try {
    return getConfig(env)
  } catch {
    return { LOG_LEVEL: 'info', ENVIRONMENT: 'production' }
  }
}
