/**
 * Database access. D1 is accessed through Drizzle's D1 driver — no connection
 * pooling or singletons (Workers create a fresh binding context per request;
 * persistent connections are not available at the edge).
 */
import { type DrizzleD1Database, drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'

export type Database = DrizzleD1Database<typeof schema>

export function createDb(d1: D1Database): Database {
  return drizzle(d1, { schema })
}

export { schema }
