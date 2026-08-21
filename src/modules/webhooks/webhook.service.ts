/** Persistence + queueing for inbound webhook events. */
import type { Database } from '../../db'
import { webhookEvents } from '../../db/schema'
import type { QueueService } from '../../services/queue.service'

export class WebhookService {
  constructor(
    private readonly db: Database,
    private readonly queue: QueueService,
  ) {}

  /**
   * Record an event id before processing. Returns false when the event was
   * already recorded — the caller acknowledges duplicates without reprocessing.
   */
  async recordEvent(provider: string, eventId: string): Promise<boolean> {
    try {
      await this.db.insert(webhookEvents).values({ id: eventId, provider })
      return true
    } catch (error) {
      // Unique violation => duplicate delivery; anything else is a real failure.
      if (error instanceof Error && error.message.includes('UNIQUE')) return false
      throw error
    }
  }

  async enqueue(input: {
    provider: string
    eventId: string
    body: Record<string, unknown>
  }): Promise<void> {
    await this.queue.send({
      type: 'PROCESS_WEBHOOK_EVENT',
      payload: { provider: input.provider, eventId: input.eventId, body: input.body },
    })
  }
}
