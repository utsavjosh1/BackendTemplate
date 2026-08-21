/**
 * Auth business logic: registration, login, refresh-token rotation, logout,
 * and API key lifecycle. Token formats are an implementation detail —
 * services and repositories never leak them into controllers raw.
 */
import { AUTH } from '../../config/constants'
import type { Database } from '../../db'
import type { User } from '../../db/schema'
import { type ApiKeyEnvironment, generateApiKey } from '../../lib/api-keys'
import { hashPassword, randomToken, sha256Hex, signJwt, verifyPassword } from '../../lib/crypto'
import { UsersRepository } from '../../repositories/users.repository'
import { addSeconds, nowSeconds } from '../../utils/dates'
import { AuthenticationError, ConflictError } from '../../utils/errors'
import { ApiKeysRepository, SessionsRepository } from './api-keys.repository'

export interface TokenPair {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

export class AuthService {
  private readonly users: UsersRepository
  private readonly sessions: SessionsRepository
  private readonly apiKeys: ApiKeysRepository

  constructor(
    db: Database,
    private readonly jwtSecret: string,
  ) {
    this.users = new UsersRepository(db)
    this.sessions = new SessionsRepository(db)
    this.apiKeys = new ApiKeysRepository(db)
  }

  async register(
    input: { email: string; password: string; name: string },
    meta?: { userAgent?: string },
  ): Promise<{
    user: User
    tokens: TokenPair
  }> {
    const existing = await this.users.findByEmail(input.email)
    if (existing) throw new ConflictError('An account with this email already exists')

    const user = await this.users.create({
      id: randomToken(12),
      email: input.email,
      name: input.name,
      passwordHash: await hashPassword(input.password),
    })
    const tokens = await this.issueTokens(user.id, meta?.userAgent)
    return { user, tokens }
  }

  async login(
    input: { email: string; password: string },
    meta?: { userAgent?: string },
  ): Promise<{
    user: User
    tokens: TokenPair
  }> {
    const user = await this.users.findByEmail(input.email)
    // Same error for unknown email and wrong password (no account enumeration).
    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new AuthenticationError('Invalid email or password')
    }
    const tokens = await this.issueTokens(user.id, meta?.userAgent)
    return { user, tokens }
  }

  /**
   * Refresh token rotation: the used token is revoked and a fresh pair issued.
   * Reuse of a rotated token fails — clients must persist the newest pair.
   */
  async refresh(refreshToken: string): Promise<{ user: User; tokens: TokenPair }> {
    const hash = await sha256Hex(refreshToken)
    const session = await this.sessions.findActiveByTokenHash(hash)
    if (!session) throw new AuthenticationError('Invalid or expired refresh token')

    await this.sessions.revoke(session.id)
    await this.sessions.markUsed(session.id)

    const user = await this.users.findById(session.userId)
    if (!user) throw new AuthenticationError('Account no longer exists')

    const tokens = await this.issueTokens(user.id)
    return { user, tokens }
  }

  async logout(refreshToken: string): Promise<boolean> {
    const hash = await sha256Hex(refreshToken)
    const session = await this.sessions.findActiveByTokenHash(hash)
    if (!session) return false
    return this.sessions.revoke(session.id)
  }

  // --- API keys -------------------------------------------------------------

  async createApiKey(input: {
    userId: string
    organizationId?: string
    name: string
    environment: ApiKeyEnvironment
    scopes: string[]
    expiresInDays?: number
  }): Promise<{ key: UserApiKeyView; secret: string }> {
    const generated = await generateApiKey(input.environment)
    const row = await this.apiKeys.create({
      id: randomToken(12),
      userId: input.userId,
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
      name: input.name,
      keyHash: generated.hash,
      keyPrefix: generated.prefix,
      environment: input.environment,
      scopes: input.scopes,
      ...(input.expiresInDays !== undefined
        ? { expiresAt: nowSeconds() + input.expiresInDays * 86_400 }
        : {}),
    })
    return {
      secret: generated.raw, // displayed exactly once
      key: {
        id: row.id,
        name: row.name,
        environment: row.environment,
        scopes: row.scopes,
        keyPrefix: row.keyPrefix,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt ?? null,
      },
    }
  }

  async listApiKeys(userId: string): Promise<UserApiKeyView[]> {
    const rows = await this.apiKeys.listByUser(userId)
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      environment: row.environment,
      scopes: row.scopes,
      keyPrefix: row.keyPrefix,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt ?? null,
    }))
  }

  async revokeApiKey(id: string, userId: string): Promise<boolean> {
    return this.apiKeys.revoke(id, userId)
  }

  // --- helpers ---------------------------------------------------------------

  private async issueTokens(userId: string, userAgent?: string): Promise<TokenPair> {
    const accessToken = await signJwt(
      {
        sub: userId,
        typ: 'access',
        iat: nowSeconds(),
        exp: nowSeconds() + AUTH.ACCESS_TOKEN_TTL_SECONDS,
      },
      this.jwtSecret,
    )
    const refreshToken = randomToken(32)
    await this.sessions.create({
      id: randomToken(12),
      userId,
      refreshTokenHash: await sha256Hex(refreshToken),
      userAgent: userAgent?.slice(0, 255) ?? null,
      expiresAt: Math.floor(
        addSeconds(new Date(), AUTH.REFRESH_TOKEN_TTL_SECONDS).getTime() / 1000,
      ),
    })
    return { accessToken, refreshToken, expiresIn: AUTH.ACCESS_TOKEN_TTL_SECONDS }
  }
}

export interface UserApiKeyView {
  id: string
  name: string
  environment: 'live' | 'test'
  scopes: string[]
  keyPrefix: string
  createdAt: number
  expiresAt: number | null
}
