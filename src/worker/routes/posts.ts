import { isValidSlug, makeExcerpt, rowToPost, validatePostInput } from '../../shared/validation.js'
import { makeSlug } from '../translate.js'
import type { Auth } from '../auth/index.js'
import { can } from '../auth/index.js'
import { newId } from '../crypto.js'
import { err, json, nowIso, type DeckEnv } from '../d1.js'

async function getPost(env: DeckEnv, idOrSlug: string) {
  const row = await env.DB.prepare(
    'SELECT * FROM posts WHERE (id = ? OR slug = ?) AND deleted_at IS NULL',
  )
    .bind(idOrSlug, idOrSlug)
    .first<Record<string, unknown>>()
  return row ? rowToPost(row) : null
}

async function uniqueSlug(env: DeckEnv, base: string): Promise<string> {
  let slug = base
  for (let i = 2; i < 100; i++) {
    const row = await env.DB.prepare('SELECT id FROM posts WHERE slug = ?').bind(slug).first()
    if (!row) return slug
    slug = `${base}-${i}`
  }
  return `${base}-${newId().slice(0, 8)}`
}

export async function handlePosts(request: Request, env: DeckEnv, auth: Auth | null, pathname: string): Promise<Response> {
  const url = new URL(request.url)
  const parts = pathname.split('/').filter(Boolean) // api/v1/posts[/id]
  const id = parts[3]

  if (request.method === 'GET' && !id) {
    if (!can(auth, 'posts:read')) return err(401, 'unauthorized')
    const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 100)
    const offset = Math.max(parseInt(url.searchParams.get('offset') ?? '0', 10) || 0, 0)
    const tag = url.searchParams.get('tag')
    const q = url.searchParams.get('q')
    const conditions = ['deleted_at IS NULL']
    const params: unknown[] = []
    if (tag) {
      conditions.push("tags LIKE ?")
      params.push(`%"${tag.replace(/["%_]/g, '')}"%`)
    }
    if (q) {
      conditions.push('(title LIKE ? OR excerpt LIKE ? OR summary_markdown LIKE ?)')
      const like = `%${q.replace(/[%_]/g, '')}%`
      params.push(like, like, like)
    }
    const where = `WHERE ${conditions.join(' AND ')}`
    const rows = await env.DB.prepare(
      `SELECT * FROM posts ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    )
      .bind(...params, limit, offset)
      .all<Record<string, unknown>>()
    const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM posts ${where}`)
      .bind(...params)
      .first<{ n: number }>()
    return json({ posts: rows.results.map(rowToPost), total: total?.n ?? 0, limit, offset })
  }

  if (request.method === 'GET' && id) {
    if (!can(auth, 'posts:read')) return err(401, 'unauthorized')
    const post = await getPost(env, decodeURIComponent(id))
    return post ? json({ post }) : err(404, 'post not found')
  }

  if (request.method === 'POST' && !id) {
    if (!can(auth, 'posts:write')) return err(403, 'posts:write scope required')
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return err(400, 'invalid JSON body')
    }
    const v = validatePostInput(body)
    if (!v.ok) return err(400, v.error)
    const postId = newId()
    const now = nowIso()
    const slug = await uniqueSlug(env, await makeSlug(v.value.title, postId.slice(0, 8), env.AI))
    await env.DB.prepare(
      `INSERT INTO posts (id, slug, title, source_urls, discussion_urls, summary_url, summary_markdown, excerpt, tags, cover_url, visibility, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(
        postId, slug, v.value.title, JSON.stringify(v.value.source_urls),
        JSON.stringify(v.value.discussion_urls), v.value.summary_url,
        v.value.summary_markdown, makeExcerpt(v.value.summary_markdown),
        JSON.stringify(v.value.tags), v.value.cover_url, v.value.visibility, now, now,
      )
      .run()
    const post = await getPost(env, postId)
    return json({ post }, 201)
  }

  if ((request.method === 'PUT' || request.method === 'PATCH') && id) {
    if (!can(auth, 'posts:write')) return err(403, 'posts:write scope required')
    const existing = await getPost(env, decodeURIComponent(id))
    if (!existing) return err(404, 'post not found')
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return err(400, 'invalid JSON body')
    }
    if (!body || typeof body !== 'object' || typeof (body as Record<string, unknown>).version !== 'number')
      return err(400, 'version is required for updates (optimistic concurrency)')
    const expected = (body as Record<string, unknown>).version as number
    if (expected !== existing.version)
      return err(409, 'stale version — re-read the post and retry', { current_version: existing.version })
    // A slug change is allowed on update (it renames the post's URL). It must
    // be a valid slug and unique across posts.
    const rawSlug = (body as Record<string, unknown>).slug
    let newSlug = existing.slug
    if (rawSlug !== undefined) {
      if (!isValidSlug(rawSlug)) return err(400, 'slug must be lowercase ascii words joined by single dashes')
      newSlug = rawSlug
      if (newSlug !== existing.slug) {
        const clash = await env.DB.prepare('SELECT id FROM posts WHERE slug = ? AND id != ?').bind(newSlug, existing.id).first()
        if (clash) return err(409, 'slug already in use')
      }
    }
    // Validate the merged post, so a partial patch cannot smuggle in bad data.
    const merged = { ...existing, ...(body as Record<string, unknown>), version: undefined }
    delete (merged as Record<string, unknown>).version
    const v = validatePostInput(merged)
    if (!v.ok) return err(400, v.error)
    const now = nowIso()
    await env.DB.prepare(
      `UPDATE posts SET slug = ?, title = ?, source_urls = ?, discussion_urls = ?, summary_url = ?,
        summary_markdown = ?, excerpt = ?, tags = ?, cover_url = ?, visibility = ?,
        version = version + 1, updated_at = ? WHERE id = ? AND version = ?`,
    )
      .bind(
        newSlug, v.value.title, JSON.stringify(v.value.source_urls), JSON.stringify(v.value.discussion_urls),
        v.value.summary_url, v.value.summary_markdown, makeExcerpt(v.value.summary_markdown),
        JSON.stringify(v.value.tags), v.value.cover_url, v.value.visibility, now, existing.id, expected,
      )
      .run()
    const post = await getPost(env, existing.id)
    return json({ post })
  }

  if (request.method === 'DELETE' && id) {
    if (!can(auth, 'posts:write')) return err(403, 'posts:write scope required')
    const existing = await getPost(env, decodeURIComponent(id))
    if (!existing) return err(404, 'post not found')
    await env.DB.prepare('UPDATE posts SET deleted_at = ?, version = version + 1 WHERE id = ?')
      .bind(nowIso(), existing.id)
      .run()
    return json({ deleted: true, id: existing.id })
  }

  return err(405, 'method not allowed')
}
