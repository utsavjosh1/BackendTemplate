/**
 * Users business logic. Authorization decisions that need platform context
 * (e.g. only admins may assign roles) live here; repositories stay logic-free.
 */
import type { Database } from '../../db'
import { buildCursorPage, decodeCursor } from '../../lib/pagination'
import { UsersRepository } from '../../repositories/users.repository'
import { AuthorizationError, NotFoundError, ValidationError } from '../../utils/errors'

export interface PublicUser {
  id: string
  email: string
  name: string
  role: 'user' | 'admin'
  createdAt: number
}

function toPublicUser(user: {
  id: string
  email: string
  name: string
  role: 'user' | 'admin'
  createdAt: number
}): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  }
}

export class UsersService {
  private readonly users: UsersRepository

  constructor(db: Database) {
    this.users = new UsersRepository(db)
  }

  async getById(id: string): Promise<PublicUser> {
    const user = await this.users.findById(id)
    if (!user) throw new NotFoundError('User')
    return toPublicUser(user)
  }

  async update(
    actingUserId: string,
    targetUserId: string,
    patch: { name?: string; role?: 'user' | 'admin' },
    actingRole: 'user' | 'admin',
  ): Promise<PublicUser> {
    // Only admins may mutate other users or change roles.
    if (actingUserId !== targetUserId && actingRole !== 'admin') {
      throw new AuthorizationError()
    }
    if (patch.role !== undefined && actingRole !== 'admin') {
      throw new AuthorizationError('Only admins can change roles')
    }
    const updated = await this.users.updateProfile(targetUserId, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
    })
    if (!updated) throw new NotFoundError('User')
    return toPublicUser(updated)
  }

  /** Offset pagination — fine for bounded admin consoles. */
  async list(
    page: number,
    limit: number,
  ): Promise<{ items: PublicUser[]; total: number; totalPages: number }> {
    const offset = (page - 1) * limit
    const { rows, total } = await this.users.listPaginated(offset, limit)
    return {
      items: rows.map(toPublicUser),
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    }
  }

  /**
   * Cursor pagination over a stable sort (createdAt DESC, id DESC) — preferred
   * for large/public datasets since it stays correct as rows are inserted.
   */
  async listCursor(
    limit: number,
    cursor?: string,
  ): Promise<{ items: PublicUser[]; nextCursor: string | null; hasMore: boolean }> {
    const decoded = cursor ? decodeCursor(cursor) : undefined
    if (cursor && !decoded) throw new ValidationError('Invalid cursor')
    const rows = await this.users.listByCreatedAtDesc(
      limit + 1,
      decoded ? { value: decoded.v, id: decoded.id } : undefined,
    )
    const page = buildCursorPage({
      rows: rows.map(toPublicUser),
      sortValue: (user) => String(user.createdAt),
      requestedLimit: limit,
    })
    return page
  }
}
