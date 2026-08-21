import { and, desc, eq, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../db'
import { type User, users } from '../db/schema'

/** Data access for users. No business logic lives here. */
export class UsersRepository {
  constructor(private readonly db: Database) {}

  async findById(id: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1)
    return row ?? null
  }

  async findByEmail(email: string): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1)
    return row ?? null
  }

  async create(input: Pick<User, 'id' | 'email' | 'passwordHash' | 'name'>): Promise<User> {
    const [row] = await this.db
      .insert(users)
      .values({
        id: input.id,
        email: input.email.toLowerCase(),
        passwordHash: input.passwordHash,
        name: input.name,
      })
      .returning()
    return row as User
  }

  async updateProfile(id: string, patch: Partial<Pick<User, 'name'>>): Promise<User | null> {
    const [row] = await this.db
      .update(users)
      .set({ ...patch, updatedAt: sql`(unixepoch())` })
      .where(eq(users.id, id))
      .returning()
    return row ?? null
  }

  /** Soft-ish delete: removes auth material immediately; row kept for audit via cascades. */
  async delete(id: string): Promise<boolean> {
    const result = await this.db.delete(users).where(eq(users.id, id)).returning({ id: users.id })
    return result.length > 0
  }

  async listPaginated(offset: number, limit: number): Promise<{ rows: User[]; total: number }> {
    const rows = await this.db
      .select()
      .from(users)
      .offset(offset)
      .limit(limit)
      .orderBy(users.createdAt)
    const counts = await this.db.select({ count: sql<number>`count(*)::int` }).from(users)
    return { rows, total: (counts[0]?.count ?? 0) as number }
  }

  /** Cursor page over (createdAt DESC, id DESC). Fetches `limit + 1` so the caller can detect hasMore. */
  async listByCreatedAtDesc(
    limitPlusOne: number,
    cursor?: { value: string; id: string } | undefined,
  ): Promise<User[]> {
    const condition = cursor
      ? or(
          lt(users.createdAt, Number(cursor.value)),
          and(eq(users.createdAt, Number(cursor.value)), lt(users.id, cursor.id)),
        )
      : undefined
    return this.db
      .select()
      .from(users)
      .where(condition)
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(limitPlusOne)
  }
}
