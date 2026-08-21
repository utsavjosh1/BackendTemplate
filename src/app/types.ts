import type { AppConfig } from '../config/env'
import type { Logger } from '../lib/logger'

/**
 * Hono context typing. All routes/middleware derive their generics from here so
 * binding and variable types are never re-declared.
 */
export interface Variables {
  config: AppConfig
  requestId: string
  logger: Logger
  auth?: AuthContext
}

export interface AuthContext {
  userId: string
  email?: string
  /** Platform role from the user record — never trusted from the client. */
  platformRole: 'user' | 'admin'
  organizationId?: string
  /** Role within the active organization. */
  organizationRole?: 'owner' | 'admin' | 'member'
  scopes?: string[]
  viaApiKey: boolean
}

export type HonoEnv = { Bindings: import('../types/env').Env; Variables: Variables }
