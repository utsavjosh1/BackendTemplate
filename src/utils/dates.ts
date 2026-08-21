/** Small date/time helpers shared across modules. All times are epoch seconds/ms UTC. */

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

export function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000)
}

export function isExpired(expiresAt: number, reference: number = nowSeconds()): boolean {
  return expiresAt <= reference
}

export function isoTimestamp(): string {
  return new Date().toISOString()
}
