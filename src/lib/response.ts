/**
 * Consistent API response envelopes. These are *pure builders* returning plain
 * payloads; route handlers pass them to `c.json()`, and the global error
 * middleware serializes errors. See README "API response format".
 */
import type { AppError } from '../utils/errors'

export interface PaginationMeta {
  page: number
  limit: number
  total: number
  totalPages: number
}

export interface CursorPaginationMeta {
  nextCursor: string | null
  hasMore: boolean
}

export interface OkEnvelope<T> {
  success: true
  data: T
}

export interface PaginatedEnvelope<T, P = PaginationMeta> extends OkEnvelope<T> {
  pagination: P
}

export function ok<T>(data: T): OkEnvelope<T> {
  return { success: true, data }
}

/** Offset-style pagination envelope. */
export function okPaginated<T>(
  data: T[],
  pagination: PaginationMeta,
): PaginatedEnvelope<T[], PaginationMeta> {
  return { success: true, data, pagination }
}

/** Cursor-style pagination envelope (preferred for large datasets). */
export function okCursorPaginated<T>(
  data: T[],
  pagination: CursorPaginationMeta,
): PaginatedEnvelope<T[], CursorPaginationMeta> {
  return { success: true, data, pagination }
}

export function errorEnvelope(
  error: AppError,
  requestId?: string,
): {
  success: false
  error: { code: string; message: string; details?: unknown; requestId?: string }
} {
  return {
    success: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
      ...(requestId ? { requestId } : {}),
    },
  }
}
