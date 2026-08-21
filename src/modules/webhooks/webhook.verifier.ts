/**
 * Webhook signature verification with replay protection.
 *
 * Expected headers:
 *   X-Webhook-Signature: sha256=<hex hmac of raw body>
 *   X-Webhook-Timestamp: <unix seconds>   (must be within tolerance)
 *
 * The signature covers `<timestamp>.<rawBody>` so captured payloads cannot be
 * replayed beyond the timestamp window. Provider-specific formats (e.g. the
 * Stripe `t=...,v1=...` scheme) can be added as additional verifier configs
 * without touching route handlers.
 */
import { SECURITY } from '../../config/constants'
import { hmacVerify } from '../../lib/crypto'
import { nowSeconds } from '../../utils/dates'
import { AuthenticationError, ExternalServiceError } from '../../utils/errors'

export interface VerifierConfig {
  secret: string
  signatureHeader: string
  timestampHeader: string
  /** Signature prefix used by the provider, e.g. "sha256=" or "v1=". */
  scheme: string
  toleranceSeconds: number
}

export interface IncomingSignature {
  signature?: string | undefined
  timestamp?: string | undefined
}

export class WebhookVerifier {
  readonly config: VerifierConfig

  constructor(config: Partial<VerifierConfig> = {}) {
    this.config = {
      secret: config.secret ?? '',
      signatureHeader: config.signatureHeader ?? 'X-Webhook-Signature',
      timestampHeader: config.timestampHeader ?? 'X-Webhook-Timestamp',
      scheme: config.scheme ?? 'sha256=',
      toleranceSeconds: config.toleranceSeconds ?? SECURITY.WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
    }
  }

  async verify(rawBody: string, incoming: IncomingSignature): Promise<void> {
    const { signature, timestamp } = incoming
    if (!signature || !timestamp) {
      throw new AuthenticationError('Missing webhook signature')
    }
    if (this.config.secret.length === 0) {
      throw new ExternalServiceError('webhook-secret')
    }

    // 1. Replay protection: reject stale timestamps before doing crypto work.
    const ts = Number(timestamp)
    if (!Number.isInteger(ts) || Math.abs(nowSeconds() - ts) > this.config.toleranceSeconds) {
      throw new AuthenticationError('Webhook timestamp outside allowed window')
    }

    // 2. Signature over "<timestamp>.<body>".
    const expectedScheme = this.config.scheme.toLowerCase()
    const provided = signature.trim().toLowerCase()
    if (!provided.startsWith(expectedScheme)) {
      throw new AuthenticationError('Unsupported webhook signature format')
    }
    const valid = await hmacVerify(
      this.config.secret,
      `${timestamp}.${rawBody}`,
      provided.slice(expectedScheme.length),
    )
    if (!valid) {
      throw new AuthenticationError('Invalid webhook signature')
    }
  }
}
