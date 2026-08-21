/**
 * Worker entrypoint: HTTP fetch, queue consumer, and scheduled (cron) handlers.
 * All three are thin adapters over src/app and src/jobs.
 */

import { createApp } from './app/app'
import { getConfig } from './config/env'
import { createDb } from './db'
import { createQueueConsumer } from './jobs/queue/consumer'
import { runCleanup } from './jobs/scheduled/cleanup'
import type { QueueMessage } from './jobs/types'
import { createEmailProviderFromEnv } from './services/email.service'
import type { Env } from './types/env'

const app = createApp()

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx)
  },

  async queue(batch, env): Promise<void> {
    const emailProvider = createEmailProviderFromEnv(
      env as unknown as Record<string, string | undefined>,
    )
    // Workers types model queue payloads as unknown at the handler boundary;
    // our typed contract lives in QueueMessage.
    await createQueueConsumer(emailProvider)(batch as unknown as MessageBatch<QueueMessage>, env)
  },

  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const config = getConfig(env)
    await runCleanup({ db: createDb(config.DB), logLevel: config.LOG_LEVEL })
  },
} satisfies ExportedHandler<Env>
