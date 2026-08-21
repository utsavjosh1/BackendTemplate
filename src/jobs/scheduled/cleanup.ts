/**
 * Scheduled (cron) handlers — kept fully separate from HTTP routes.
 * Current crontab (wrangler.toml): daily at 03:00 UTC.
 *
 * All tasks are idempotent and safe to re-run: they delete by predicate, not
 * by "everything processed since last run".
 */
import { sql } from 'drizzle-orm'
import type { Database } from '../../db'
import { createLogger, parseLogLevel } from '../../lib/logger'
import { ApiKeysRepository } from '../../modules/auth/api-keys.repository'
import { OrganizationsService } from '../../modules/organizations/organizations.service'

export interface ScheduledContext {
  db: Database
  logLevel: string
}

export async function runCleanup(
  ctx: ScheduledContext,
): Promise<{ expiredSessions: number; expiredApiKeys: number; emptyOrgs: number }> {
  const logger = createLogger(parseLogLevel(ctx.logLevel), { component: 'cron-cleanup' })
  const results = { expiredSessions: 0, expiredApiKeys: 0, emptyOrgs: 0 }

  // 1. Refresh-token sessions past expiry (grace period of 1 day for audit).
  const deletedSessions = await ctx.db.run(
    sql`DELETE FROM sessions WHERE expires_at <= unixepoch() - 86400`,
  )
  results.expiredSessions = deletedSessions.meta.changes ?? 0

  // 2. API keys expired > 30 days ago.
  const apiKeys = new ApiKeysRepository(ctx.db)
  const deletedKeys = await apiKeys.deleteExpired()
  results.expiredApiKeys = deletedKeys.length

  // 3. Organizations with no members older than 30 days.
  const orgs = new OrganizationsService(ctx.db)
  const deletedOrgs = await orgs.deleteEmptyOlderThan(30)
  results.emptyOrgs = deletedOrgs.length

  logger.info('cleanup.completed', results)
  return results
}
