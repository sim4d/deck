import { isValidSlug, makeExcerpt, rowToPost, validatePostInput } from '../../shared/validation.js'
import { makeSlug } from '../translate.js'
import type { Scope } from '../../shared/types.js'
import { authenticate, can, isOwner } from '../auth/index.js'
import { newId, randomToken } from '../crypto.js'
import { err, json, nowIso, type DeckEnv } from '../d1.js'
import { decodeBase64Image, deleteImage, storeImage } from '../images.js'

/**
 * MCP over Streamable HTTP, hand-rolled (no SDK — the SDK's `agents`
 * transport fights Workers' stateless model and adds ~100 kB for a protocol
 * that is, for this server, five JSON-RPC methods).
 *
 * Auth is the same Bearer PAT as the REST API, or the owner session cookie.
 * Scope is enforced per tool: read tools need posts:read, write tools need
 * posts:write, share_create/share_revoke are owner-only in v1 (a PAT can
 * post content, but only the owner can mint public links for it).
 */

interface ToolDef {
  name: string
  description: string
  scope: Scope | 'owner'
  inputSchema: Record<string, unknown>
}

const TOOLS: ToolDef[] = [
  {
    name: 'deck_overview', description: 'How many posts the deck has, and the newest ones (title, slug, tags, date).', scope: 'posts:read',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', description: 'Max posts to return (default 10)' } } },
  },
  {
    name: 'post_list', description: 'List posts, newest first. Supports tag filter and text search.', scope: 'posts:read',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer' }, offset: { type: 'integer' }, tag: { type: 'string' }, q: { type: 'string' } } },
  },
  {
    name: 'post_get', description: 'Get one post by id or slug, including the full summary_markdown.', scope: 'posts:read',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Post id or slug' } }, required: ['id'] },
  },
  {
    name: 'post_create', description: 'Create a post (one tile). A text post needs title + at least one source_urls entry; a picture post needs only title + an image (image_base64 + image_mime, or cover_url for an already-hosted image). summary_markdown is the full Chinese summary text; summary_url is the link to the external markdown file, if any.', scope: 'posts:write',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' }, source_urls: { type: 'array', items: { type: 'string' } },
        discussion_urls: { type: 'array', items: { type: 'string' } }, summary_url: { type: 'string' },
        summary_markdown: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
        cover_url: { type: 'string' },
        image_base64: { type: 'string', description: 'Picture post image bytes, base64-encoded (JPEG/PNG/WebP/GIF/AVIF)' },
        image_mime: { type: 'string', description: 'MIME type of image_base64, e.g. image/png' },
        visibility: { type: 'string', enum: ['private', 'public'] },
      },
      required: ['title'],
    },
  },
  {
    name: 'post_update', description: 'Update a post. version (from post_get) is required; a stale version is refused with 409-style error. slug renames the post URL and must be unique.', scope: 'posts:write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' }, version: { type: 'integer' }, title: { type: 'string' },
        slug: { type: 'string', description: 'New URL slug: lowercase ascii words joined by single dashes' },
        source_urls: { type: 'array', items: { type: 'string' } }, discussion_urls: { type: 'array', items: { type: 'string' } },
        summary_url: { type: 'string' }, summary_markdown: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } }, cover_url: { type: 'string' },
        image_base64: { type: 'string', description: 'Replacement picture bytes, base64-encoded' },
        image_mime: { type: 'string', description: 'MIME type of image_base64, e.g. image/png' },
        visibility: { type: 'string', enum: ['private', 'public'] },
      },
      required: ['id', 'version'],
    },
  },
  {
    name: 'post_delete', description: 'Soft-delete a post.', scope: 'posts:write',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'purge_old_posts',
    description: 'Permanently delete soft-deleted posts older than a grace period, including their R2 cover images, to free Cloudflare storage. Only touches posts already soft-deleted (deleted_at set) whose slug starts with `prefix` and whose deleted_at is older than `days`. Never touches live posts or posts with a different slug prefix.',
    scope: 'posts:write',
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string', description: 'Slug prefix to purge, e.g. city-morning-beijing- or trend-briefing-' },
        days: { type: 'number', description: 'Grace period in days after soft-delete before a post is permanently purged (default 30, minimum 0)' },
      },
      required: ['prefix'],
    },
  },
  {
    name: 'share_create', description: 'Create a public share link for a post (owner only). Returns https://deck.sim4ai.com/p/<token>.', scope: 'owner',
    inputSchema: { type: 'object', properties: { post_id: { type: 'string' }, expires_in_days: { type: 'number' } }, required: ['post_id'] },
  },
  {
    name: 'share_revoke', description: 'Revoke a share link by share id (owner only).', scope: 'owner',
    inputSchema: { type: 'object', properties: { share_id: { type: 'string' } }, required: ['share_id'] },
  },
]

async function getPostRow(env: DeckEnv, idOrSlug: string) {
  return env.DB.prepare('SELECT * FROM posts WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
    .bind(idOrSlug, idOrSlug)
    .first<Record<string, unknown>>()
}

async function uniqueSlug(env: DeckEnv, base: string): Promise<string> {
  let slug = base
  for (let i = 2; i < 100; i++) {
    if (!(await env.DB.prepare('SELECT id FROM posts WHERE slug = ?').bind(slug).first())) return slug
    slug = `${base}-${i}`
  }
  return `${base}-${newId().slice(0, 8)}`
}

type McpResult = Record<string, unknown>

/** Upload image_base64 via the shared helper and replace it with cover_url. */
async function withUploadedImage(
  env: DeckEnv,
  origin: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const out = { ...args }
  if (out.image_base64 !== undefined) {
    if (typeof out.image_base64 !== 'string' || !out.image_base64) throw new Error('image_base64 must be a non-empty base64 string')
    if (typeof out.image_mime !== 'string' || !out.image_mime) throw new Error('image_mime is required with image_base64')
    const bytes = decodeBase64Image(out.image_base64)
    if (!bytes) throw new Error('invalid image_base64')
    const stored = await storeImage(env, bytes, out.image_mime, origin)
    if (!stored.ok) throw new Error(stored.error)
    out.cover_url = stored.url
  }
  delete out.image_base64
  delete out.image_mime
  return out
}

async function callTool(env: DeckEnv, origin: string, name: string, args: Record<string, unknown>): Promise<McpResult> {
  switch (name) {
    case 'deck_overview': {
      const limit = Math.min(Math.max(typeof args.limit === 'number' ? args.limit : 10, 1), 50)
      const rows = await env.DB.prepare('SELECT * FROM posts WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ?')
        .bind(limit).all<Record<string, unknown>>()
      const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM posts WHERE deleted_at IS NULL').first<{ n: number }>()
      return { total: total?.n ?? 0, posts: rows.results.map((r) => { const p = rowToPost(r); return { id: p.id, slug: p.slug, title: p.title, excerpt: p.excerpt, tags: p.tags, created_at: p.created_at } }) }
    }
    case 'post_list': {
      const limit = Math.min(Math.max(typeof args.limit === 'number' ? args.limit : 50, 1), 100)
      const offset = Math.max(typeof args.offset === 'number' ? args.offset : 0, 0)
      const conditions = ['deleted_at IS NULL']
      const params: unknown[] = []
      if (typeof args.tag === 'string' && args.tag) { conditions.push('tags LIKE ?'); params.push(`%"${args.tag.replace(/["%_]/g, '')}"%`) }
      if (typeof args.q === 'string' && args.q) {
        conditions.push('(title LIKE ? OR excerpt LIKE ? OR summary_markdown LIKE ?)')
        const like = `%${args.q.replace(/[%_]/g, '')}%`; params.push(like, like, like)
      }
      const where = `WHERE ${conditions.join(' AND ')}`
      const rows = await env.DB.prepare(`SELECT * FROM posts ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...params, limit, offset).all<Record<string, unknown>>()
      return { posts: rows.results.map(rowToPost) }
    }
    case 'post_get': {
      const row = await getPostRow(env, String(args.id ?? ''))
      if (!row) throw new Error('post not found')
      return { post: rowToPost(row) }
    }
    case 'post_create': {
      const v = validatePostInput(await withUploadedImage(env, origin, args))
      if (!v.ok) throw new Error(v.error)
      const id = newId()
      const now = nowIso()
      const slug = await uniqueSlug(env, await makeSlug(v.value.title, id.slice(0, 8), env.AI))
      await env.DB.prepare(
        `INSERT INTO posts (id, slug, title, source_urls, discussion_urls, summary_url, summary_markdown, excerpt, tags, cover_url, visibility, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).bind(id, slug, v.value.title, JSON.stringify(v.value.source_urls), JSON.stringify(v.value.discussion_urls), v.value.summary_url, v.value.summary_markdown, makeExcerpt(v.value.summary_markdown), JSON.stringify(v.value.tags), v.value.cover_url, v.value.visibility, now, now).run()
      const row = await getPostRow(env, id)
      return { post: row ? rowToPost(row) : null }
    }
    case 'post_update': {
      const row = await getPostRow(env, String(args.id ?? ''))
      if (!row) throw new Error('post not found')
      const existing = rowToPost(row)
      if (typeof args.version !== 'number') throw new Error('version is required')
      if (args.version !== existing.version) throw new Error(`stale version — current version is ${existing.version}`)
      const updateArgs = await withUploadedImage(env, origin, args)
      let newSlug = existing.slug
      if (updateArgs.slug !== undefined) {
        if (!isValidSlug(updateArgs.slug)) throw new Error('slug must be lowercase ascii words joined by single dashes')
        newSlug = updateArgs.slug
        if (newSlug !== existing.slug) {
          const clash = await env.DB.prepare('SELECT id FROM posts WHERE slug = ? AND id != ?').bind(newSlug, existing.id).first()
          if (clash) throw new Error('slug already in use')
        }
      }
      const merged = { ...existing, ...updateArgs }
      delete (merged as Record<string, unknown>).version
      const v = validatePostInput(merged)
      if (!v.ok) throw new Error(v.error)
      await env.DB.prepare(
        `UPDATE posts SET slug=?, title=?, source_urls=?, discussion_urls=?, summary_url=?, summary_markdown=?, excerpt=?, tags=?, cover_url=?, visibility=?, version=version+1, updated_at=? WHERE id=? AND version=?`,
      ).bind(newSlug, v.value.title, JSON.stringify(v.value.source_urls), JSON.stringify(v.value.discussion_urls), v.value.summary_url, v.value.summary_markdown, makeExcerpt(v.value.summary_markdown), JSON.stringify(v.value.tags), v.value.cover_url, v.value.visibility, nowIso(), existing.id, args.version).run()
      const updated = await getPostRow(env, existing.id)
      return { post: updated ? rowToPost(updated) : null }
    }
    case 'post_delete': {
      const row = await getPostRow(env, String(args.id ?? ''))
      if (!row) throw new Error('post not found')
      await env.DB.prepare('UPDATE posts SET deleted_at=?, version=version+1 WHERE id=?').bind(nowIso(), row.id as string).run()
      return { deleted: true, id: row.id }
    }
    case 'purge_old_posts': {
      if (typeof args.prefix !== 'string' || !args.prefix || !/^[a-z0-9-]+$/.test(args.prefix)) {
        throw new Error('prefix is required and must be a lowercase slug prefix like city-morning-beijing-')
      }
      const prefix = args.prefix
      const days = typeof args.days === 'number' && Number.isFinite(args.days) && args.days >= 0 ? args.days : 30
      const cutoff = new Date(Date.now() - days * 86400000).toISOString()
      const rows = await env.DB.prepare(
        'SELECT * FROM posts WHERE deleted_at IS NOT NULL AND slug LIKE ? AND deleted_at < ? ORDER BY deleted_at ASC',
      ).bind(`${prefix}%`, cutoff).all<Record<string, unknown>>()
      const purged: Array<Record<string, unknown>> = []
      for (const row of rows.results) {
        const id = row.id as string
        const slug = row.slug as string
        const coverUrl = typeof row.cover_url === 'string' ? row.cover_url : ''
        let coverDeleted = false
        let coverError: string | undefined
        try {
          coverDeleted = await deleteImage(env, coverUrl, origin)
        } catch (e) {
          coverError = e instanceof Error ? e.message : String(e)
        }
        await env.DB.prepare('DELETE FROM shares WHERE post_id = ?').bind(id).run()
        await env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id).run()
        const entry: Record<string, unknown> = { id, slug, cover_deleted: coverDeleted }
        if (coverError !== undefined) entry.cover_error = coverError
        purged.push(entry)
      }
      return { purged, count: purged.length }
    }
    case 'share_create': {
      const post = await getPostRow(env, String(args.post_id ?? ''))
      if (!post) throw new Error('post not found')
      const expiresAt = typeof args.expires_in_days === 'number' && args.expires_in_days > 0
        ? new Date(Date.now() + args.expires_in_days * 86400000).toISOString() : null
      const token = randomToken(24)
      const id = newId()
      await env.DB.prepare('INSERT INTO shares (id, token, post_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, token, post.id as string, nowIso(), expiresAt).run()
      return { share: { id, token, post_id: post.id, expires_at: expiresAt, url: `${origin}/p/${token}` } }
    }
    case 'share_revoke': {
      await env.DB.prepare('UPDATE shares SET revoked_at=? WHERE id=?').bind(nowIso(), String(args.share_id ?? '')).run()
      return { revoked: true, id: args.share_id }
    }
    default:
      throw new Error(`unknown tool: ${name}`)
  }
}

export async function handleMcp(request: Request, env: DeckEnv): Promise<Response> {
  if (request.method !== 'POST') return err(405, 'MCP requires POST (Streamable HTTP)')
  const auth = await authenticate(request, env)
  if (!auth) return err(401, 'unauthorized — send Authorization: Bearer deck_pat_… or log in as owner')
  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return err(400, 'invalid JSON-RPC body')
  }
  const { jsonrpc, method, params, id } = body as { jsonrpc?: string; method?: string; params?: Record<string, unknown>; id?: string | number }
  const origin = new URL(request.url).origin
  const result = (r: unknown) => json({ jsonrpc: '2.0', result: r, id: id ?? null })
  const error = (code: number, message: string) => json({ jsonrpc: '2.0', error: { code, message }, id: id ?? null })

  // Notifications (no id) get an empty 202, per JSON-RPC.
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return new Response(null, { status: 202 })
  }
  if (method === 'initialize') {
    const requested = (params as Record<string, unknown>)?.protocolVersion
    return result({
      protocolVersion: typeof requested === 'string' ? requested : '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'deck', version: '0.1.0' },
      instructions: 'Deck: one tile per post. Use post_create with title and either source_urls + summary_markdown (Chinese summary) or a picture (image_base64 + image_mime, or cover_url for an already-hosted image). Use share_create (owner only) for a public link.',
    })
  }
  if (method === 'ping') return result({})
  if (method === 'tools/list') {
    return result({
      tools: TOOLS.filter((t) => t.scope === 'owner' ? isOwner(auth) : can(auth, t.scope)).map((t) => ({
        name: t.name, description: t.description, inputSchema: t.inputSchema,
      })),
    })
  }
  if (method === 'tools/call') {
    const p = (params ?? {}) as Record<string, unknown>
    const toolName = p.name as string
    const tool = TOOLS.find((t) => t.name === toolName)
    if (!tool) return error(-32602, `unknown tool: ${toolName}`)
    if (tool.scope === 'owner' ? !isOwner(auth) : !can(auth, tool.scope)) {
      return result({ content: [{ type: 'text', text: `forbidden: this key lacks ${tool.scope} scope` }], isError: true })
    }
    try {
      const out = await callTool(env, origin, toolName, (p.arguments ?? {}) as Record<string, unknown>)
      return result({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'tool failed'
      return result({ content: [{ type: 'text', text: message }], isError: true })
    }
  }
  void jsonrpc
  return error(-32601, `method not found: ${method}`)
}
