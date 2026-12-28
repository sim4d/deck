/** WebCrypto helpers. No secret is ever stored or logged in full. */
export async function sha256Hex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Constant-time comparison for hex hashes (prevents timing oracles). */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** `nBytes` of randomness, URL-safe base64-ish. 24 bytes = 192 bits. */
export function randomToken(nBytes = 32): string {
  const bytes = new Uint8Array(nBytes)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += URL_SAFE[b % 64]
  return out
}

export function newId(): string {
  return crypto.randomUUID()
}
