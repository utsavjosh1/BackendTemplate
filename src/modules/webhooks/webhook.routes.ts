/**
 * Inbound webhooks (provider -> us). Flow:
 *   POST /webhooks/:provider
 *     -> signature + timestamp verification (replay protection)
 *     -> event id recorded in D1 as an idempotency ledger
 *     -> raw event enqueued for async processing; 202 returned immediately
 *
 * Never process an unverified webhook. Never do slow work inside the handler.
 */

import type { Context } from 'hono'
import { Hono } from 'hono'
import type { HonoEnv } from '../../app/types'
import { SECURITY } from '../../config/constants'
import { getConfig } from '../../config/env'
import { createDb } from '../../db'
import { randomToken } from '../../lib/crypto'
import { QueueService } from '../../services/queue.service'
import { ValidationError } from '../../utils/errors'
import { WebhookService } from './webhook.service'
import { WebhookVerifier } from './webhook.verifier'

export const webhookRoutes = new Hono<HonoEnv>()

function services(c: Context<HonoEnv>): { verifier: WebhookVerifier; service: WebhookService } {
  const config = getConfig(c.env)
  const verifier = new WebhookVerifier({
    secret: config.JWT_SECRET, // replace with per-provider secrets via `wrangler secret put`
    timestampHeader: 'X-Webhook-Timestamp',
    signatureHeader: 'X-Webhook-Signature',
    scheme: 'sha256=',
    toleranceSeconds: SECURITY.WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
  })
  const queue = new QueueService(config.JOB_QUEUE)
  return { verifier, service: new WebhookService(createDb(config.DB), queue) }
}

webhookRoutes.post('/:provider', async (c) => {
  const provider = c.req.param('provider')
  if (!/^[a-z0-9_-]{1,32}$/.test(provider)) throw new ValidationError('Unknown webhook provider')

  const { verifier, service } = services(c)
  const rawBody = await c.req.text()

  // 1. Verify authenticity BEFORE any parsing/persistence.
  await verifier.verify(rawBody, {
    signature: c.req.header(verifier.config.signatureHeader),
    timestamp: c.req.header(verifier.config.timestampHeader),
  })

  let body: Record<string, unknown>
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>
  } catch {
    throw new ValidationError('Webhook body must be valid JSON')
  }

  // 2. Idempotency: providers retry; the same eventId must be processed once.
  const eventId = typeof body.id === 'string' ? body.id : randomToken(16)
  const inserted = await service.recordEvent(provider, eventId)
  if (!inserted) {
    return c.json({ received: true, duplicate: true })
  }

  // 3. Enqueue and acknowledge fast.
  await service.enqueue({ provider, eventId, body })
  return c.json({ received: true }, 202)
})
