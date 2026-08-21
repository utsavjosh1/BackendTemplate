/**
 * Server-side Cloudflare Turnstile verification.
 * The secret key never leaves the server; tokens come from the client widget.
 * Verification is skipped only when no secret is configured (local dev) —
 * production deployments must set TURNSTILE_SECRET_KEY.
 */
import { ExternalServiceError } from '../utils/errors'

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

export interface TurnstileResult {
  success: boolean
  errors?: string[]
}

export class TurnstileService {
  constructor(private readonly secretKey: string | undefined) {}

  get enabled(): boolean {
    return this.secretKey !== undefined && this.secretKey.length > 0
  }

  /** Throws ExternalServiceError on transport failure; returns result otherwise. */
  async verify(token: unknown, remoteIp?: string): Promise<TurnstileResult> {
    if (!this.enabled) return { success: true }
    if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
      return { success: false, errors: ['invalid-input-response'] }
    }
    const body = new FormData()
    body.set('secret', this.secretKey as string)
    body.set('response', token)
    if (remoteIp) body.set('remoteip', remoteIp)

    let response: Response
    try {
      response = await fetch(SITEVERIFY_URL, { method: 'POST', body })
    } catch (error) {
      throw new ExternalServiceError('turnstile', { cause: error })
    }
    if (!response.ok) throw new ExternalServiceError('turnstile')
    const data = (await response.json()) as { success: boolean; 'error-codes'?: string[] }
    return { success: data.success === true, errors: data['error-codes'] }
  }
}
