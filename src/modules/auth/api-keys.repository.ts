import { and, eq, gt, isNull, or, sql } from 'drizzle-orm'
import type { Database } from '../../db'
import { type ApiKey, apiKeys, type Session, sessions } from '../../db/schema'

/** Data access for refresh-token sessions and API keys. */
export class SessionsRepository {
  constructor(private readonly db: Database) {}

  async create(input: Omit<Session, 'revokedAt' | 'lastUsedAt' | 'createdAt'>): Promise<Session> {
    const [row] = await this.db.insert(sessions).values(input).returning()
    return row as Session
  }

  async findActiveByTokenHash(hash: string): Promise<Session | null> {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.refreshTokenHash, hash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, sql`(unixepoch())`),
        ),
      )
      .limit(1)
    return row ?? null
  }

  async revoke(id: string): Promise<boolean> {
    const rows = await this.db
      .update(sessions)
      .set({ revokedAt: sql`(unixepoch())` })
      .where(and(eq(sessions.id, id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id })
    return rows.length > 0
  }

  async markUsed(id: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ lastUsedAt: sql`(unixepoch())` })
      .where(eq(sessions.id, id))
  }
}

export class ApiKeysRepository {
  constructor(private readonly db: Database) {}

  async create(input: typeof apiKeys.$inferInsert): Promise<ApiKey> {
    const [row] = await this.db.insert(apiKeys).values(input).returning()
    return row as ApiKey
  }

  /** Active = not revoked, not expired. */
  async findActiveByKeyHash(keyHash: string): Promise<ApiKey | null> {
    const [row] = await this.db
      .select()
      .from(apiKeys)
      .where(
        and(
          eq(apiKeys.keyHash, keyHash),
          isNull(apiKeys.revokedAt),
          or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, sql`(unixepoch())`)),
        ),
      )
      .limit(1)
    return row ?? null
  }

  async touchLastUsed(id: string): Promise<void> {
    await this.db.update(apiKeys).set({ lastUsedAt: sql`(unixepoch())` }).where(eq(apiKeys.id, id))
  }

  async revoke(id: string, userId: string): Promise<boolean> {
    const rows = await this.db
      .update(apiKeys)
      .set({ revokedAt: sql`(unixepoch())` })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)))
      .returning({ id: apiKeys.id })
    return rows.length > 0
  }

  async listByUser(userId: string): Promise<ApiKey[]> {
    return this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.userId, userId))
      .orderBy(sql`${apiKeys.createdAt} DESC`)
  }

  /** Cleanup target for the cron job. */
  deleteExpired(): Promise<{ id: string }[]> {
    return this.db
      .delete(apiKeys)
      .where(
        and(
          sql`${apiKeys.expiresAt} IS NOT NULL`,
          sql`${apiKeys.expiresAt} <= unixepoch() - 2592000`,
        ),
      )
      .returning({ id: apiKeys.id })
  }
}
