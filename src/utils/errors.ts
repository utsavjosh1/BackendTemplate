/**
 * Central application error hierarchy.
 * Every error carries: machine-readable `code`, HTTP `status`, safe `message`
 * and optional `details`. Internal errors never leak stack traces to clients —
 * the global error handler decides what is safe to expose (see error.middleware).
 */

export interface AppErrorOptions {
  details?: unknown
  cause?: unknown
}

export class AppError extends Error {
  readonly code: string
  readonly status: number
  /** True when the message is safe to return to API clients verbatim. */
  expose: boolean
  readonly details?: unknown

  constructor(code: string, status: number, message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause })
    this.name = new.target.name
    this.code = code
    this.status = status
    this.expose = true
    this.details = options.details
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Invalid request data', options: AppErrorOptions = {}) {
    super('VALIDATION_ERROR', 400, message, options)
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required', options: AppErrorOptions = {}) {
    super('AUTHENTICATION_ERROR', 401, message, options)
  }
}

export class AuthorizationError extends AppError {
  constructor(message = 'Insufficient permissions', options: AppErrorOptions = {}) {
    super('AUTHORIZATION_ERROR', 403, message, options)
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource', options: AppErrorOptions = {}) {
    super('RESOURCE_NOT_FOUND', 404, `${resource} not found`, options)
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource already exists', options: AppErrorOptions = {}) {
    super('CONFLICT_ERROR', 409, message, options)
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number
  constructor(
    retryAfterSeconds: number,
    message = 'Too many requests',
    options: AppErrorOptions = {},
  ) {
    super('RATE_LIMIT_EXCEEDED', 429, message, options)
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** Failures of upstream/third-party services. Message is NOT exposed by default. */
export class ExternalServiceError extends AppError {
  constructor(service: string, options: AppErrorOptions = {}) {
    super('EXTERNAL_SERVICE_ERROR', 502, `Upstream service '${service}' failed`, {
      ...options,
    })
    this.expose = false
  }
}

export class InternalServerError extends AppError {
  constructor(message = 'Internal server error', options: AppErrorOptions = {}) {
    super('INTERNAL_SERVER_ERROR', 500, message, options)
    this.expose = false
  }
}

/** Normalize unknown thrown values into an AppError for the global handler. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  if (error instanceof Response) {
    return new InternalServerError('Unexpected response thrown', { cause: error })
  }
  return new InternalServerError('Internal server error', { cause: error })
}
