import type { Scope } from '../../shared/types.js'
import { randomToken, sha256Hex } from '../crypto.js'
import type { DeckEnv } from '../d1.js'

export const PAT_PREFIX = 'deck_pat_'

export interface PatInfo {
  id: string
  name: string
  scopes: Scope[]
}

function parseScopes(raw: string): Scope[] {
  try {
    const arr = JSON.parse(raw) as unknown[]
    return arr.filter((s): s is Scope => s === 'posts:read' || s === 'posts:write')
  } catch {
    return []
  }
}

/** Mint a PAT. Returns the full key exactly once — the caller must show it
 * to the owner and never store it. Only the hash is persisted. */
export async function mintPat(
  env: DeckEnv,
  name: string,
  scopes: Scope[],
  expiresAt: string | null,
): Promise<{ key: string; info: PatInfo; prefix: string }> {
  const key = PAT_PREFIX + randomToken(32) // 256 bits of entropy after the prefix
  const id = crypto.randomUUID()
  await env.DB.prepare(
    'INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, name, key.slice(0, 12), await sha256Hex(key), JSON.stringify(scopes), new Date().toISOString(), expiresAt)
    .run()
  return { key, info: { id, name, scopes }, prefix: key.slice(0, 12) }
}

/** Verify a presented Bearer key. Returns null for unknown / revoked / expired. */
export async function verifyPat(env: DeckEnv, presented: string): Promise<PatInfo | null> {
  if (!presented.startsWith(PAT_PREFIX)) return null
  const row = await env.DB.prepare(
    'SELECT id, name, scopes, expires_at, revoked_at FROM api_keys WHERE key_hash = ?',
  )
    .bind(await sha256Hex(presented))
    .first<Record<string, unknown>>()
  if (!row || row.revoked_at) return null
  if (row.expires_at && new Date(row.expires_at as string) <= new Date()) return null
  // Best-effort last-used tracking; a failure here must not fail the request.
  try {
    await env.DB.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), row.id)
      .run()
  } catch {
    /* ignore */
  }
  return { id: row.id as string, name: row.name as string, scopes: parseScopes(row.scopes as string) }
}

export function hasScope(info: PatInfo, scope: Scope): boolean {
  return info.scopes.includes(scope)
}
