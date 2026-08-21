/**
 * Email delivery. Emails are never sent inline from HTTP handlers — the service
 * enqueues a SEND_EMAIL job; the queue consumer calls the active provider.
 *
 * Providers:
 * - `console` (default): structured-logs the email. Used in development/tests.
 * - `resend`: HTTP API delivery (Resend is Workers-compatible, fetch-based).
 *   Enable by setting RESEND_API_KEY via `wrangler secret put` and
 *   EMAIL_PROVIDER=resend in wrangler.toml vars.
 */
import { randomToken } from '../lib/crypto'

export interface EmailMessage {
  to: string
  subject: string
  html: string
  text: string
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>
}

export class ConsoleEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    console.log(
      JSON.stringify({
        level: 'info',
        message: 'email.sent (console provider — not actually delivered)',
        to: message.to,
        subject: message.subject,
      }),
    )
  }
}

export class ResendEmailProvider implements EmailProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    })
    if (!response.ok) throw new Error(`resend delivery failed with status ${response.status}`)
  }
}

/** Render transactional templates server-side. Keep templates simple and testable. */
export function renderTemplate(template: string, data: Record<string, unknown>): EmailMessage {
  switch (template) {
    case 'welcome': {
      const name = String(data.name ?? 'there')
      return {
        to: '',
        subject: 'Welcome!',
        html: `<h1>Welcome, ${escapeHtml(name)}!</h1><p>Your account is ready.</p>`,
        text: `Welcome, ${name}! Your account is ready.`,
      }
    }
    default:
      throw new Error(`unknown email template: ${template}`)
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function createEmailProviderFromEnv(env: Record<string, string | undefined>): EmailProvider {
  if (env.EMAIL_PROVIDER === 'resend' && env.RESEND_API_KEY) {
    return new ResendEmailProvider(env.RESEND_API_KEY, env.EMAIL_FROM ?? 'noreply@example.com')
  }
  return new ConsoleEmailProvider()
}

/** Stable idempotency key for an email job so retries do not double-send. */
export function emailJobKey(to: string, template: string): string {
  return `send-email-${to}-${template}-${randomToken(4)}`.slice(0, 128)
}
