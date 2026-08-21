/** Shared OpenAPI schema helpers + validation error handling. */

import type { Context, MiddlewareHandler } from 'hono'
import { z } from 'zod'
import type { HonoEnv } from '../app/types'

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().optional(),
  }),
})

export function successEnvelope<T extends z.ZodTypeAny>(data: T) {
  return z.object({ success: z.literal(true), data })
}

export const paginationMetaSchema = z.object({
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
})

/**
 * Uniform validation-failure responses for all OpenAPI routes.
 * Without this, @hono/zod-openapi returns raw Zod issues; we map them into the
 * standard `{ success:false, error:{ code:'VALIDATION_ERROR', details } }` envelope.
 *
 * Matches @hono/zod-openapi's `defaultHook` signature loosely enough to stay
 * compatible across route targets ('json' | 'query' | 'param').
 */
type ValidationResult =
  | { success: true }
  | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } }

export function standardValidationHook(
  result: ValidationResult,
  c: Context<HonoEnv>,
): Response | undefined {
  if (!result.success) {
    const body = {
      success: false as const,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request data',
        details: result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        })),
      },
    }
    return c.json(body as unknown as Record<string, unknown>, 400) as unknown as Response
  }
  return undefined
}

/** Re-exported for convenience when composing middleware manually. */
export type ValidationHook = (result: ValidationResult, c: Context<HonoEnv>) => Response | undefined
export type { MiddlewareHandler }
