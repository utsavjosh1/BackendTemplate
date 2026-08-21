/** Discriminated union of background jobs pushed onto Cloudflare Queues. */
export type QueueMessage = SendEmailMessage | ProcessWebhookEventMessage

interface BaseJob {
  /** Unique per logical job — used for idempotency and log correlation. */
  jobId: string
  attempts?: number
}

export type SendEmailMessage = BaseJob & {
  type: 'SEND_EMAIL'
  payload: {
    to: string
    template: 'verify-email' | 'password-reset' | 'welcome'
    data: Record<string, unknown>
  }
}

export type ProcessWebhookEventMessage = BaseJob & {
  type: 'PROCESS_WEBHOOK_EVENT'
  payload: {
    provider: string
    eventId: string
    body: Record<string, unknown>
  }
}
