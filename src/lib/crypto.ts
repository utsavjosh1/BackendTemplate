/**
 * Cryptography built exclusively on Web Crypto (available in both Workers and Bun).
 * No Node-only libraries (bcrypt/argon2) — PBKDF2-SHA256 is the Workers-compatible
 * choice for password hashing.
 */
import { randomToken } from '../utils/strings'

const PBKDF2_ITERATIONS = 100_000
const HASH_ALGORITHM = 'SHA-256'

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    if (Number.isNaN(byte)) throw new Error('invalid hex string')
    out[i] = byte
  }
  return out
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(HASH_ALGORITHM, new TextEncoder().encode(input))
  return bytesToHex(new Uint8Array(digest))
}

/** Constant-time comparison of two equal-length hex strings. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

// --- Password hashing (PBKDF2) ---------------------------------------------

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    keyMaterial,
    256,
  )
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false
  const [, iterationsRaw, saltHex, expectedHex] = parts as [string, string, string, string]
  const iterations = Number.parseInt(iterationsRaw, 10)
  if (!Number.isFinite(iterations) || iterations < 1) return false
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: hexToBytes(saltHex),
      iterations,
    },
    keyMaterial,
    256,
  )
  // Compare in constant time to avoid leaking information via early exit.
  return timingSafeEqual(bytesToHex(new Uint8Array(bits)), expectedHex.toLowerCase())
}

// --- HMAC signatures (webhooks, signed payloads) ----------------------------

export async function hmacSignHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return bytesToHex(new Uint8Array(signature))
}

export async function hmacVerify(
  secret: string,
  payload: string,
  signatureHex: string,
): Promise<boolean> {
  const expected = await hmacSignHex(secret, payload)
  return timingSafeEqual(expected, signatureHex.toLowerCase())
}

// --- JWT (HS256) -------------------------------------------------------------

interface JwtPayloadClaims {
  sub: string
  exp: number
  iat: number
  [claim: string]: unknown
}

function base64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function base64UrlDecodeToString(input: string): string {
  const padded = input.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

export async function signJwt(claims: JwtPayloadClaims, secret: string): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = base64UrlEncode(JSON.stringify(claims))
  const signature = await hmacSignHex(secret, `${header}.${body}`)
  return `${header}.${body}.${signature.replace(/=/g, '')}`
}

export async function verifyJwt(token: string, secret: string): Promise<JwtPayloadClaims | null> {
  const segments = token.split('.')
  if (segments.length !== 3) return null
  const [header, body, signature] = segments as [string, string, string]
  const validSignature = await hmacVerify(secret, `${header}.${body}`, signature)
  if (!validSignature) return null

  let claims: JwtPayloadClaims
  try {
    claims = JSON.parse(base64UrlDecodeToString(body)) as JwtPayloadClaims
  } catch {
    return null
  }
  if (typeof claims.exp !== 'number' || claims.exp <= Math.floor(Date.now() / 1000)) return null
  return claims
}

// --- Opaque token helpers (refresh tokens, API keys) --------------------------

export { randomToken, sha256Hex }
