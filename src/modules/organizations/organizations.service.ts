/**
 * Organizations: the container for multi-tenancy (user → organization → role).
 * Kept deliberately small: create an organization, list memberships, add a
 * member. Grow roles/permissions here as the authorization model matures.
 */
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../../db'
import { organizationMembers, organizations, users } from '../../db/schema'
import { randomToken } from '../../lib/crypto'
import { AuthorizationError, ConflictError, NotFoundError } from '../../utils/errors'
import { slugify } from '../../utils/strings'

export type OrgRole = 'owner' | 'admin' | 'member'

export interface OrgView {
  id: string
  name: string
  slug: string
  createdAt: number
}

export class OrganizationsService {
  constructor(private readonly db: Database) {}

  async create(userId: string, input: { name: string }): Promise<OrgView> {
    const slug = `${slugify(input.name)}-${randomToken(3)}`
    const result = await this.db.transaction(async (tx) => {
      const insertedOrgs = await tx
        .insert(organizations)
        .values({ id: randomToken(12), name: input.name, slug })
        .returning()
      const org = insertedOrgs[0]
      if (!org) throw new Error('organization insert returned no row')
      await tx.insert(organizationMembers).values({
        id: randomToken(12),
        organizationId: org.id,
        userId,
        role: 'owner',
      })
      return org
    })
    return { id: result.id, name: result.name, slug: result.slug, createdAt: result.createdAt }
  }

  /** Memberships for a user. */
  async listForUser(userId: string): Promise<Array<OrgView & { role: OrgRole }>> {
    return this.db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        createdAt: organizations.createdAt,
        role: organizationMembers.role,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(eq(organizationMembers.userId, userId))
  }

  async requireMembership(
    userId: string,
    organizationId: string,
    minimumRole?: Exclude<OrgRole, 'member'>,
  ): Promise<{ role: OrgRole }> {
    const [membership] = await this.db
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.userId, userId),
          eq(organizationMembers.organizationId, organizationId),
        ),
      )
      .limit(1)
    if (!membership) throw new NotFoundError('Organization')

    if (minimumRole) {
      const hierarchy: Record<OrgRole, number> = { owner: 3, admin: 2, member: 1 }
      if (hierarchy[membership.role] < hierarchy[minimumRole]) throw new AuthorizationError()
    }
    return membership
  }

  async addMember(
    actingUserId: string,
    organizationId: string,
    newMemberEmail: string,
    role: OrgRole,
  ): Promise<void> {
    await this.requireMembership(actingUserId, organizationId, 'admin')
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, newMemberEmail.toLowerCase()))
      .limit(1)
    if (!user) throw new NotFoundError('User to invite')
    const existing = await this.db
      .select({ id: organizationMembers.id })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, organizationId),
          eq(organizationMembers.userId, user.id),
        ),
      )
      .limit(1)
    if (existing.length > 0) throw new ConflictError('User is already a member')

    await this.db.insert(organizationMembers).values({
      id: randomToken(12),
      organizationId,
      userId: user.id,
      role,
    })
  }

  /** Cleanup target for cron jobs: remove orgs with no remaining members, older than 30 days. */
  deleteEmptyOlderThan(days = 30): Promise<{ id: string }[]> {
    return this.db
      .delete(organizations)
      .where(
        and(
          sql`${organizations.createdAt} <= unixepoch() - ${days * 86_400}`,
          sql`NOT EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = ${organizations.id})`,
        ),
      )
      .returning({ id: organizations.id })
  }
}
