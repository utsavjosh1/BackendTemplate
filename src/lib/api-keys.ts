/**
 * API key generation/parsing. Keys are shown to the user exactly once;
 * only the SHA-256 hash is persisted.
 *
 * Format: `nb_<env>_<secret>` where env ∈ {live, test} and secret is 32 random
 * hex chars. The prefix is stored alongside the hash for display purposes.
 */

import { randomToken } from '../utils/strings'
import { sha256Hex } from './crypto'

export type ApiKeyEnvironment = 'live' | 'test'

const KEY_PATTERN = /^nb_(live|test)_([0-9a-f]{32})$/

export interface ParsedApiKey {
  environment: ApiKeyEnvironment
}

export function parseApiKey(raw: string): ParsedApiKey | null {
  const match = KEY_PATTERN.exec(raw)
  if (!match) return null
  return { environment: match[1] as ApiKeyEnvironment }
}

export interface GeneratedApiKey {
  /** Full key — returned to the caller once, never persisted. */
  raw: string
  /** SHA-256 of the full key — the only value stored in the database. */
  hash: string
  /** Short prefix kept for display ("nb_live_1a2b3c4d"). */
  prefix: string
}

export async function generateApiKey(environment: ApiKeyEnvironment): Promise<GeneratedApiKey> {
  const secret = randomToken(16)
  const raw = `nb_${environment}_${secret}`
  return {
    raw,
    hash: await sha256Hex(raw),
    prefix: raw.slice(0, 12),
  }
}
