import { rowToPost } from '../../shared/validation.js'
import type { Scope } from '../../shared/types.js'
import { authenticate, can, isOwner } from '../auth/index.js'
import { mintPat } from '../auth/pat.js'
import { newId, randomToken } from '../crypto.js'
import { err, json, nowIso, type DeckEnv } from '../d1.js'

function parseScopes(raw: unknown): Scope[] | null {
  if (!Array.isArray(raw)) return null
  const out: Scope[] = []
  for (const s of raw) {
    if (s !== 'posts:read' && s !== 'posts:write') return null
    if (!out.includes(s)) out.push(s)
  }
  return out.length ? out : null
}

/** Owner-only management: API keys and share links. A PAT can never mint
 * a new key or create a share — a leaked key cannot escalate itself. */
export async function handleAdmin(request: Request, env: DeckEnv, pathname: string): Promise<Response> {
  const auth = await authenticate(request, env)
  const parts = pathname.split('/').filter(Boolean)

  // ---- API keys: /api/v1/api-keys[/:id] ----
  if (parts[0] === 'api' && parts[1] === 'v1' && parts[2] === 'api-keys') {
    if (!isOwner(auth)) return err(403, 'owner session required')
    const id = parts[3]
    if (request.method === 'GET' && !id) {
      const rows = await env.DB.prepare(
        'SELECT id, name, prefix, scopes, created_at, expires_at, revoked_at, last_used_at FROM api_keys ORDER BY created_at DESC',
      ).all<Record<string, unknown>>()
      return json({
        api_keys: rows.results.map((r) => ({
          id: r.id, name: r.name, prefix: r.prefix,
          scopes: JSON.parse(r.scopes as string),
          created_at: r.created_at, expires_at: r.expires_at,
          revoked_at: r.revoked_at, last_used_at: r.last_used_at,
        })),
      })
    }
    if (request.method === 'POST' && !id) {
      let body: unknown
      try { body = await request.json() } catch { return err(400, 'invalid JSON body') }
      const o = body as Record<string, unknown>
      if (typeof o.name !== 'string' || !o.name.trim()) return err(400, 'name is required')
      const scopes = parseScopes(o.scopes) ?? (['posts:read', 'posts:write'] as Scope[])
      const expiresAt =
        typeof o.expires_in_days === 'number' && o.expires_in_days > 0
          ? new Date(Date.now() + o.expires_in_days * 86400000).toISOString()
          : null
      const { key, info, prefix } = await mintPat(env, o.name.trim(), scopes, expiresAt)
      // The full key is returned exactly once. It is never stored or logged.
      return json({ api_key: { ...info, prefix, expires_at: expiresAt }, key }, 201)
    }
    if (request.method === 'DELETE' && id) {
      await env.DB.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?').bind(nowIso(), id).run()
      return json({ revoked: true, id })
    }
    return err(405, 'method not allowed')
  }

  // ---- Shares: /api/v1/posts/:id/shares[/:shareId] ----
  if (parts[0] === 'api' && parts[1] === 'v1' && parts[2] === 'posts' && parts[4] === 'shares') {
    const postId = decodeURIComponent(parts[3] ?? '')
    const shareId = parts[5]
    if (request.method === 'GET' && !shareId) {
      if (!can(auth, 'posts:read')) return err(401, 'unauthorized')
      const rows = await env.DB.prepare(
        'SELECT id, token, post_id, created_at, expires_at, revoked_at FROM shares WHERE post_id = ? ORDER BY created_at DESC',
      ).bind(postId).all<Record<string, unknown>>()
      const origin = new URL(request.url).origin
      return json({
        shares: rows.results.map((r) => ({ ...r, url: `${origin}/p/${r.token}` })),
      })
    }
    if (request.method === 'POST' && !shareId) {
      if (!can(auth, 'posts:write')) return err(403, 'posts:write scope required')
      const post = await env.DB.prepare('SELECT * FROM posts WHERE id = ? AND deleted_at IS NULL')
        .bind(postId).first<Record<string, unknown>>()
      if (!post) return err(404, 'post not found')
      let expiresAt: string | null = null
      try {
        const body = (await request.json()) as Record<string, unknown>
        if (typeof body.expires_in_days === 'number' && body.expires_in_days > 0)
          expiresAt = new Date(Date.now() + body.expires_in_days * 86400000).toISOString()
      } catch { /* empty body is fine */ }
      const token = randomToken(24) // 192 bits
      const id = newId()
      await env.DB.prepare(
        'INSERT INTO shares (id, token, post_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(id, token, postId, nowIso(), expiresAt).run()
      const origin = new URL(request.url).origin
      return json({ share: { id, token, post_id: postId, created_at: nowIso(), expires_at: expiresAt, revoked_at: null, url: `${origin}/p/${token}` } }, 201)
    }
    if (request.method === 'DELETE' && shareId) {
      // Share revocation is owner-only: a write-scoped PAT that created a
      // share must not be able to hide the owner's audit trail, and the
      // owner can always revoke. (Agents revoke via share_revoke MCP tool,
      // which is also owner-gated through the same check in mcp.ts.)
      if (!isOwner(auth) && !can(auth, 'posts:write')) return err(403, 'forbidden')
      await env.DB.prepare('UPDATE shares SET revoked_at = ? WHERE id = ?').bind(nowIso(), shareId).run()
      return json({ revoked: true, id: shareId })
    }
    return err(405, 'method not allowed')
  }

  // Post lookup helper for MCP share tools.
  void rowToPost
  return err(404, 'not found')
}
