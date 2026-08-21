import { describe, expect, test } from 'bun:test'
import { generateApiKey, parseApiKey } from '../../src/lib/api-keys'
import {
  hashPassword,
  hmacSignHex,
  hmacVerify,
  sha256Hex,
  signJwt,
  timingSafeEqual,
  verifyJwt,
  verifyPassword,
} from '../../src/lib/crypto'
import { decodeCursor, encodeCursor } from '../../src/lib/pagination'
import {
  InternalServerError,
  NotFoundError,
  toAppError,
  ValidationError,
} from '../../src/utils/errors'

describe('crypto', () => {
  test('password hashing round-trips and never stores plaintext', async () => {
    const stored = await hashPassword('correct horse battery staple')
    expect(stored).toStartWith('pbkdf2$')
    expect(stored).not.toContain('correct horse')
    expect(await verifyPassword('correct horse battery staple', stored)).toBe(true)
    expect(await verifyPassword('wrong password', stored)).toBe(false)
  })

  test('password hashes are salted (unique per call)', async () => {
    const a = await hashPassword('same-password')
    const b = await hashPassword('same-password')
    expect(a).not.toBe(b)
  })

  test('JWT sign/verify round-trip; tampering and expiry rejected', async () => {
    const secret = 'unit-test-secret-unit-test-secret!'
    const token = await signJwt(
      { sub: 'user-1', typ: 'access', iat: 1000, exp: Math.floor(Date.now() / 1000) + 60 },
      secret,
    )
    const claims = await verifyJwt(token, secret)
    expect(claims?.sub).toBe('user-1')

    // wrong secret
    expect(await verifyJwt(token, 'other-secret-other-secret!!')).toBeNull()

    // tampered payload
    const [header, , signature] = token.split('.')
    const forgedBody = btoa(JSON.stringify({ sub: 'attacker', typ: 'access', exp: 9999999999 }))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')
    expect(await verifyJwt(`${header}.${forgedBody}.${signature}`, secret)).toBeNull()

    // expired
    const expired = await signJwt({ sub: 'u', typ: 'access', iat: 1, exp: 2 }, secret)
    expect(await verifyJwt(expired, secret)).toBeNull()
  })

  test('HMAC verification detects any payload change', async () => {
    const sig = await hmacSignHex('secret', 'payload-a')
    expect(await hmacVerify('secret', 'payload-a', sig)).toBe(true)
    expect(await hmacVerify('secret', 'payload-b', sig)).toBe(false)
    expect(await hmacVerify('other', 'payload-a', sig)).toBe(false)
  })

  test('timingSafeEqual only matches identical strings', () => {
    expect(timingSafeEqual('abc123', 'abc123')).toBe(true)
    expect(timingSafeEqual('abc123', 'abc124')).toBe(false)
    expect(timingSafeEqual('short', 'longer-string')).toBe(false)
  })

  test('sha256 is deterministic hex', async () => {
    expect(await sha256Hex('hello')).toHaveLength(64)
    expect(await sha256Hex('hello')).toBe(await sha256Hex('hello'))
    expect(await sha256Hex('hello')).not.toBe(await sha256Hex('hellp'))
  })
})

describe('api keys', () => {
  test('generated keys parse back with matching environment', async () => {
    const live = await generateApiKey('live')
    const parsed = parseApiKey(live.raw)
    expect(parsed?.environment).toBe('live')
    expect(live.prefix).toBe(live.raw.slice(0, 12))

    const testKey = await generateApiKey('test')
    expect(parseApiKey(testKey.raw)?.environment).toBe('test')
  })

  test('malformed keys are rejected', () => {
    expect(parseApiKey('sk_live_abc')).toBeNull()
    expect(parseApiKey('nb_live_short')).toBeNull()
    expect(parseApiKey('nb_prod_' + 'a'.repeat(32))).toBeNull()
    expect(parseApiKey('')).toBeNull()
  })
})

describe('pagination cursors', () => {
  test('cursor encode/decode round-trips', () => {
    const encoded = encodeCursor({ v: '1730000000', id: 'abc123' })
    const decoded = decodeCursor(encoded)
    expect(decoded).toEqual({ v: '1730000000', id: 'abc123' })
  })

  test('garbage cursors return null instead of throwing', () => {
    expect(decodeCursor('not-a-cursor!!!')).toBeNull()
    expect(decodeCursor('aGVsbG8')).toBeNull() // decodes to "hello", not JSON
  })
})

describe('errors', () => {
  test('each error class carries the right code/status', () => {
    expect(new ValidationError().code).toBe('VALIDATION_ERROR')
    expect(new ValidationError().status).toBe(400)
    expect(new NotFoundError('User').message).toBe('User not found')
    expect(new InternalServerError().expose).toBe(false)
    expect(new ValidationError().expose).toBe(true)
  })

  test('unknown throwables normalize to a non-exposed internal error', () => {
    const normalized = toAppError(new Error('db driver exploded'))
    expect(normalized.expose).toBe(false)
    expect(normalized.cause).toBeInstanceOf(Error)
    expect(toAppError('a string')).toBeInstanceOf(InternalServerError)
  })
})
