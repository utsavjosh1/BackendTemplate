/** Reusable cursor pagination (preferred for large datasets) and offset pagination helpers. */
import { z } from 'zod'

export const DEFAULT_PAGE_LIMIT = 20
export const MAX_PAGE_LIMIT = 100

export const limitQuery = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_PAGE_LIMIT)
  .default(DEFAULT_PAGE_LIMIT)

export const offsetPaginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: limitQuery,
})

export const cursorPaginationQuery = z.object({
  cursor: z.string().optional(),
  limit: limitQuery,
})

/**
 * Cursor format: base64url(JSON { v: sortValue, id: tieBreakerId }).
 * Cursors are opaque to clients and stable as long as the sort key does not change.
 */
interface CursorPayload {
  /** Primary sort value (e.g. ISO timestamp or numeric id as string). */
  v: string
  /** Unique tie-breaker so pagination is stable across equal sort values. */
  id: string
}

export function encodeCursor(payload: CursorPayload): string {
  return btoa(JSON.stringify(payload)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function decodeCursor(cursor: string): CursorPayload | null {
  try {
    const normalized = cursor.replaceAll('-', '+').replaceAll('_', '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const parsed = JSON.parse(atob(padded)) as Partial<CursorPayload>
    if (typeof parsed.v !== 'string' || typeof parsed.id !== 'string') return null
    return { v: parsed.v, id: parsed.id }
  } catch {
    return null
  }
}

export interface CursorPageInput<Row extends { id: string }> {
  rows: Row[]
  sortValue: (row: Row) => string
  requestedLimit: number
}

/**
 * Given a page fetched with `LIMIT requestedLimit + 1`, produce the response slice
 * plus the next cursor. The extra row signals `hasMore`.
 */
export function buildCursorPage<Row extends { id: string }>(
  input: CursorPageInput<Row>,
): { items: Row[]; nextCursor: string | null; hasMore: boolean } {
  const hasMore = input.rows.length > input.requestedLimit
  const items = hasMore ? input.rows.slice(0, input.requestedLimit) : input.rows
  const last = items.at(-1)
  const nextCursor =
    hasMore && last ? encodeCursor({ v: input.sortValue(last), id: last.id }) : null
  return { items, nextCursor, hasMore }
}
