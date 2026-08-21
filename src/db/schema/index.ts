import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/**
 * Conventions:
 * - ids are random hex tokens generated application-side (see lib/crypto).
 * - timestamps are epoch seconds (integer) — simple, sortable, timezone-free.
 * - soft deletes are avoided; revocation/expiry columns are used instead.
 */

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    role: text('role', { enum: ['user', 'admin'] })
      .notNull()
      .default('user'),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
    updatedAt: integer('updated_at').notNull().default(sql`(unixepoch())`),
  },
  (table) => [uniqueIndex('users_email_unique').on(table.email)],
)

export const organizations = sqliteTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
  },
  (table) => [uniqueIndex('organizations_slug_unique').on(table.slug)],
)

/** user -> organization membership with a role. Basis for the authorization model. */
export const organizationMembers = sqliteTable(
  'organization_members',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'admin', 'member'] })
      .notNull()
      .default('member'),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex('org_members_org_user_unique').on(table.organizationId, table.userId),
    index('org_members_user_idx').on(table.userId),
  ],
)

/** Refresh token sessions. Only SHA-256 hashes of tokens are stored. */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    userAgent: text('user_agent'),
    expiresAt: integer('expires_at').notNull(),
    revokedAt: integer('revoked_at'),
    lastUsedAt: integer('last_used_at'),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_unique').on(table.refreshTokenHash),
    index('sessions_user_idx').on(table.userId),
  ],
)

export const apiKeys = sqliteTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull(),
    keyPrefix: text('key_prefix').notNull(), // e.g. "nb_live_1a2b3c4d" for display
    environment: text('environment', { enum: ['live', 'test'] })
      .notNull()
      .default('test'),
    scopes: text('scopes', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    lastUsedAt: integer('last_used_at'),
    expiresAt: integer('expires_at'),
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex('api_keys_hash_unique').on(table.keyHash),
    index('api_keys_user_idx').on(table.userId),
  ],
)

/** Upload metadata. Object bytes live in R2 under `key`. */
export const uploads = sqliteTable(
  'uploads',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    status: text('status', { enum: ['pending', 'complete', 'deleted'] })
      .notNull()
      .default('complete'),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
  },
  (table) => [index('uploads_user_idx').on(table.userId)],
)

/** Processed webhook events — used as an idempotency ledger. */
export const webhookEvents = sqliteTable(
  'webhook_events',
  {
    id: text('id').primaryKey(), // provider event id
    provider: text('provider').notNull(),
    receivedAt: integer('received_at').notNull().default(sql`(unixepoch())`),
    processedAt: integer('processed_at'),
  },
  (table) => [uniqueIndex('webhook_events_provider_event_unique').on(table.provider, table.id)],
)

// Convenience row types inferred from schema.
export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type Organization = typeof organizations.$inferSelect
export type Session = typeof sessions.$inferSelect
export type ApiKey = typeof apiKeys.$inferSelect
export type Upload = typeof uploads.$inferSelect
