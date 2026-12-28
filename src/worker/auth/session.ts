import { randomToken, sha256Hex, timingSafeEqualHex } from '../crypto.js'
import type { DeckEnv } from '../d1.js'

export const SESSION_COOKIE = 'deck_session'
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

/** The owner password is a Worker secret, never in the repo. Compare hashes
 * in constant time. A missing secret means login is impossible (fail closed). */
export async function verifyOwnerPassword(env: DeckEnv, supplied: string): Promise<boolean> {
  const secret = env.DECK_OWNER_PASSWORD
  if (!secret || !supplied) return false
  const [a, b] = await Promise.all([sha256Hex(supplied), sha256Hex(secret)])
  return timingSafeEqualHex(a, b)
}

export async function createSession(env: DeckEnv): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken(32)
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString()
  await env.DB.prepare('INSERT INTO sessions (id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(crypto.randomUUID(), await sha256Hex(token), new Date().toISOString(), expiresAt)
    .run()
  return { token, expiresAt }
}

export async function verifySession(env: DeckEnv, token: string | null): Promise<boolean> {
  if (!token) return false
  const row = await env.DB.prepare('SELECT expires_at, revoked_at FROM sessions WHERE token_hash = ?')
    .bind(await sha256Hex(token))
    .first<Record<string, unknown>>()
  if (!row || row.revoked_at) return false
  return new Date(row.expires_at as string) > new Date()
}

export async function revokeSession(env: DeckEnv, token: string | null): Promise<void> {
  if (!token) return
  await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?')
    .bind(new Date().toISOString(), await sha256Hex(token))
    .run()
}

export function sessionCookie(token: string, expiresAt: string): string {
  // Secure requires HTTPS (deck.sim4ai.com is HTTPS; local dev over http
  // will not set a Secure cookie — use `wrangler dev` with --local + https
  // or test login against the deployed worker).
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Expires=${new Date(expiresAt).toUTCString()}`
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Secure; Expires=Thu, 01 Jan 1970 00:00:00 GMT`
}

export function readSessionCookie(request: Request): string | null {
  const header = request.headers.get('Cookie') ?? ''
  for (const part of header.split(';')) {
    const [k, v] = part.trim().split('=')
    if (k === SESSION_COOKIE && v) return decodeURIComponent(v)
  }
  return null
}
