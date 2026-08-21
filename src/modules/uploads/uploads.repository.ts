import { and, desc, eq, ne } from 'drizzle-orm'
import type { Database } from '../../db'
import { uploads } from '../../db/schema'

export type UploadRow = typeof uploads.$inferSelect

export class UploadsRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string
    userId: string
    key: string
    fileName: string
    contentType: string
    sizeBytes: number
  }): Promise<void> {
    await this.db.insert(uploads).values({
      id: input.id,
      userId: input.userId,
      key: input.key,
      fileName: input.fileName.slice(0, 255),
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
    })
  }

  async findActive(id: string): Promise<UploadRow | null> {
    const [row] = await this.db
      .select()
      .from(uploads)
      .where(and(eq(uploads.id, id), ne(uploads.status, 'deleted')))
      .limit(1)
    return row ?? null
  }

  async markDeleted(id: string): Promise<void> {
    await this.db.update(uploads).set({ status: 'deleted' }).where(eq(uploads.id, id))
  }

  async listByUser(userId: string, limit: number): Promise<UploadRow[]> {
    return this.db
      .select()
      .from(uploads)
      .where(and(eq(uploads.userId, userId), ne(uploads.status, 'deleted')))
      .orderBy(desc(uploads.createdAt))
      .limit(limit)
  }
}
