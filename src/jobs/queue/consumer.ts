/**
 * Queue consumer. Cloudflare Queues delivers batches with at-least-once
 * semantics — every handler MUST be idempotent and MUST retry safely.
 * Failed messages are retried (max_retries in wrangler.toml) with exponential
 * backoff by the platform, then land in the dead-letter queue for inspection.
 */

import { createLogger, parseLogLevel } from '../../lib/logger'
import type { EmailProvider } from '../../services/email.service'
import { renderTemplate } from '../../services/email.service'
import type { Env } from '../../types/env'
import type { QueueMessage } from '../types'

const MAX_ATTEMPTS_BEFORE_DLQ_NOTE = 5

export function createQueueConsumer(emailProvider: EmailProvider) {
  return async function queue(batch: MessageBatch<QueueMessage>, env: Env): Promise<void> {
    const logger = createLogger(parseLogLevel(env.LOG_LEVEL), { component: 'queue-consumer' })

    await Promise.all(
      batch.messages.map(async (message) => {
        const job = message.body
        const attempts = message.attempts
        logger.info('job.started', { jobId: job.jobId, type: job.type, attempts })

        try {
          switch (job.type) {
            case 'SEND_EMAIL':
              await handleSendEmail(job.payload, emailProvider)
              break
            case 'PROCESS_WEBHOOK_EVENT':
              await handleWebhookEvent(job.payload, logger)
              break
            default: {
              // Exhaustiveness check: adding a new job type without a handler fails the build.
              const exhaustive: never = job
              throw new Error(`Unhandled job type: ${JSON.stringify(exhaustive)}`)
            }
          }
          message.ack()
          logger.info('job.completed', { jobId: job.jobId, type: job.type })
        } catch (error) {
          logger.error('job.failed', {
            jobId: job.jobId,
            type: job.type,
            attempts,
            willRetry: attempts < MAX_ATTEMPTS_BEFORE_DLQ_NOTE,
            error,
          })
          message.retry({ delaySeconds: Math.min(600, 2 ** attempts * 10) })
        }
      }),
    )
  }
}

async function handleSendEmail(
  payload: { to: string; template: string; data: Record<string, unknown> },
  provider: EmailProvider,
): Promise<void> {
  const rendered = renderTemplate(payload.template, payload.data)
  await provider.send({ ...rendered, to: payload.to })
}

/**
 * Webhook event processing. Extend per-provider here; the raw event is already
 * verified and deduplicated by webhook.routes before reaching this point.
 */
async function handleWebhookEvent(
  payload: { provider: string; eventId: string; body: Record<string, unknown> },
  logger: ReturnType<typeof createLogger>,
): Promise<void> {
  // Idempotent by construction: eventId was recorded pre-enqueue, and handlers
  // below must tolerate being invoked more than once.
  switch (payload.provider) {
    case 'generic':
      logger.info('webhook.processed', { provider: payload.provider, eventId: payload.eventId })
      break
    default:
      logger.warn('webhook.unknown-provider', {
        provider: payload.provider,
        eventId: payload.eventId,
      })
  }
}
