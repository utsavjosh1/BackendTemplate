/**
 * Test infrastructure: an in-memory D1-compatible shim over bun:sqlite plus
 * stubs for KV/R2/Queue bindings.
 *
 * Why a shim instead of mocks: repositories/services execute REAL SQL through
 * the same Drizzle D1 dialect against the real migrations, so tests exercise
 * actual persistence behavior rather than mocking query results.
 */
import { Database as BunSQLiteDatabase } from 'bun:sqlite'
import type { QueueMessage } from '../../src/jobs/types'
import type { AppEnvironment, Env } from '../../src/types/env'

// --- D1 shim -----------------------------------------------------------------

type Row = Record<string, unknown>

export class D1PreparedStatementShim {
  constructor(
    private readonly sqlite: BunSQLiteDatabase,
    private readonly sqlText: string,
    private readonly params: unknown[],
  ) {}

  bind(...values: unknown[]): D1PreparedStatementShim {
    return new D1PreparedStatementShim(this.sqlite, this.sqlText, values)
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.sqlite.prepare(this.sqlText)
    const row = stmt.get(...(this.params as never[])) as Row | null
    if (row === null || row === undefined) return null
    if (colName !== undefined && colName !== '') return (row[colName] ?? null) as T
    return row as T
  }

  async run(): Promise<{ success: boolean; meta: Record<string, unknown> }> {
    const stmt = this.sqlite.prepare(this.sqlText)
    const info = stmt.run(...(this.params as never[]))
    return {
      success: true,
      meta: {
        changes: info.changes,
        last_row_id: Number(info.lastInsertRowid),
        duration: 0,
        rows_read: 0,
        rows_written: info.changes,
      },
    }
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    const stmt = this.sqlite.prepare(this.sqlText)
    const results = stmt.all(...(this.params as never[])) as T[]
    return { results }
  }

  /**
   * Tuple-mode read. Drizzle's D1 driver awaits `prepared.raw()` directly and
   * expects rows as arrays of values (not objects). bun:sqlite has no direct
   * equivalent, so we map object rows to tuples by column order.
   */
  async raw(): Promise<unknown[][]> {
    const stmt = this.sqlite.prepare(this.sqlText)
    const rows = stmt.all(...(this.params as never[])) as Row[]
    const columnNames = (stmt as unknown as { columnNames?: string[] }).columnNames ?? []
    return rows.map((row) => columnNames.map((name) => row[name]))
  }
}

export class D1Shim {
  constructor(public readonly sqlite: BunSQLiteDatabase) {}

  prepare(sqlText: string): D1PreparedStatementShim {
    return new D1PreparedStatementShim(this.sqlite, sqlText, [])
  }

  async batch<T = unknown>(statements: D1PreparedStatementShim[]): Promise<{ results: T[] }[]> {
    const out: { results: T[] }[] = []
    for (const statement of statements) {
      out.push(await statement.all<T>())
    }
    return out
  }

  async exec(sqlText: string): Promise<void> {
    this.sqlite.exec(sqlText)
  }
}

// --- KV stub -------------------------------------------------------------------

export class KvStub {
  readonly store = new Map<string, unknown>()

  get(key: string): Promise<string | null>
  get<T>(key: string, type: 'json'): Promise<T | null>
  get(key: string, type?: 'json'): Promise<string | unknown | null> {
    const value = this.store.get(key)
    if (value === undefined) return Promise.resolve(null)
    if (type === 'json') return Promise.resolve(JSON.parse(value as string))
    return Promise.resolve(value as string)
  }

  async put(key: string, value: string, _options?: KVNamespacePutOptions): Promise<void> {
    this.store.set(key, value)
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key)
  }
}

// --- R2 stub -------------------------------------------------------------------

interface StoredObjectRecord {
  body: Uint8Array
  contentType?: string
  size: number
}

export class R2Stub {
  readonly objects = new Map<string, StoredObjectRecord>()

  async put(
    key: string,
    value: ArrayBuffer | ReadableStream | string,
    options?: R2PutOptions,
  ): Promise<R2Object> {
    let bytes: Uint8Array
    if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value)
    } else if (value instanceof ReadableStream) {
      const chunks: Uint8Array[] = []
      const reader = value.getReader()
      while (true) {
        const { done, value: chunk } = await reader.read()
        if (done) break
        chunks.push(chunk)
      }
      const total = chunks.reduce((n, c) => n + c.byteLength, 0)
      bytes = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
    } else {
      bytes = new Uint8Array(value)
    }
    const httpMetadata = options?.httpMetadata as R2HTTPMetadata | undefined
    const contentType =
      typeof httpMetadata?.contentType === 'string' ? httpMetadata.contentType : undefined
    const record: StoredObjectRecord = {
      body: bytes,
      contentType,
      size: bytes.byteLength,
    }
    this.objects.set(key, record)
    return {
      key,
      size: record.size,
      uploaded: new Date(),
      httpMetadata: options?.httpMetadata,
    } as R2Object
  }

  async get(
    key: string,
  ): Promise<{
    body: ReadableStream
    size: number
    key: string
    httpMetadata: Record<string, unknown>
  } | null> {
    const record = this.objects.get(key)
    if (!record) return null
    const copy = record.body.slice()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(copy)
        controller.close()
      },
    })
    return {
      body: stream,
      size: record.size,
      key,
      httpMetadata: { contentType: record.contentType },
    }
  }

  async head(key: string): Promise<{ key: string; size: number; uploaded: Date } | null> {
    const record = this.objects.get(key)
    if (!record) return null
    return { key, size: record.size, uploaded: new Date() }
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key)
  }
}

// --- Queue stub --------------------------------------------------------------------

export class QueueStub {
  readonly messages: QueueMessage[] = []

  send(message: QueueMessage): Promise<void> {
    this.messages.push(message)
    return Promise.resolve()
  }
}

// --- App environment assembly ---------------------------------------------------------

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface TestContext {
  env: Env
  kv: KvStub
  queue: QueueStub
  r2: R2Stub
  dispose: () => void
}

/** Create a fully-stubbed app environment backed by a fresh SQLite database. */
export function createTestEnvironment(environment: AppEnvironment = 'development'): TestContext {
  const sqlite = new BunSQLiteDatabase(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')

  // Apply every migration SQL file, in order — same source of truth as production.
  const migrationsDir = join(import.meta.dir, '..', '..', 'migrations')
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const file of files) {
    sqlite.exec(readFileSync(join(migrationsDir, file), 'utf8'))
  }

  const kv = new KvStub()
  const queue = new QueueStub()
  const r2 = new R2Stub()

  const env = {
    DB: new D1Shim(sqlite) as unknown as Env['DB'],
    CACHE: kv as unknown as KVNamespace,
    BUCKET: r2 as unknown as R2Bucket,
    JOB_QUEUE: { send: (m: QueueMessage) => queue.send(m) } as unknown as Env['JOB_QUEUE'],
    ENVIRONMENT: environment,
    LOG_LEVEL: environment === 'production' ? 'info' : 'debug',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    JWT_SECRET: 'test-secret-test-secret-test-secret!!',
  } as Env

  return { env, kv, queue, r2, dispose: () => sqlite.close() }
}
