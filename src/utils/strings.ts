/** URL-safe random identifier built from crypto randomness (Workers/Bun compatible). */
export function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength))
  let out = ''
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0')
  }
  return out
}

/** Redact the middle portion of an identifier, keeping it recognizable in logs. */
export function maskIdentifier(value: string, visiblePrefix = 6, visibleSuffix = 4): string {
  if (value.length <= visiblePrefix + visibleSuffix) return '*'.repeat(value.length)
  const head = value.slice(0, visiblePrefix)
  const tail = value.slice(-visibleSuffix)
  return `${head}${'*'.repeat(Math.max(4, value.length - visiblePrefix - visibleSuffix))}${tail}`
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/(^-|-$)/g, '')
}
