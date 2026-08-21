/**
 * Typed queue producer. All background work goes through this — HTTP handlers
 * enqueue and return fast; consumers do the work (see jobs/queue/consumer.ts).
 */
import type { QueueMessage } from '../jobs/types'
import { randomToken } from '../lib/crypto'

export class QueueService {
  constructor(private readonly queue: Queue<QueueMessage>) {}

  async send(message: Omit<QueueMessage, 'jobId'> & { jobId?: string }): Promise<string> {
    const jobId = message.jobId ?? randomToken(12)
    await this.queue.send({ ...message, jobId } as QueueMessage)
    return jobId
  }
}
