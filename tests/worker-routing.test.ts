/** Regression test for the blank owner detail view (Dec 28, 2026):
 * GET /api/v1/posts/:id/shares used to be swallowed by the posts route in
 * src/worker/index.ts, which answered { post } with no `shares` key. The
 * owner Detail view then did shares.map on undefined, React unmounted the
 * whole app, and the signed-in page went blank. This test calls the worker
 * entry point end to end, so the routing order is covered — unit tests of
 * handleAdmin alone never caught it. */
import { describe, expect, it } from 'vitest'
import worker from '../src/worker/index.js'
import { mintPat } from '../src/worker/auth/pat.js'
import type { DeckEnv } from '../src/worker/d1.js'
import { MockD1 } from './mock-d1.js'

async function setup() {
  const db = new MockD1()
  const env: DeckEnv = { DB: db, ASSETS: {} as DeckEnv['ASSETS'], DECK_OWNER_PASSWORD: 'test-secret' }
  db.posts.push({
    id: 'post-1', slug: 'hello', title: 'Hello', source_urls: JSON.stringify(['https://example.com/a']),
    discussion_urls: JSON.stringify([]), summary_url: null,
    summary_markdown: '# 摘要', excerpt: '摘要',
    tags: JSON.stringify([]), cover_url: null, visibility: 'public', version: 1,
    created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
  })
  db.shares.push({
    id: 's1', token: 'goodtoken123', post_id: 'post-1',
    created_at: '2026-12-28T00:00:00.000Z', expires_at: null, revoked_at: null,
  })
  const { key } = await mintPat(env, 'test', ['posts:read', 'posts:write'], null)
  const headers = { Authorization: `Bearer ${key}` }
  return { db, env, headers }
}

describe('worker routing: shares endpoint', () => {
  it('GET /api/v1/posts/:id/shares returns { shares }, not { post }', async () => {
    const { env, headers } = await setup()
    const res = await worker.fetch(
      new Request('https://deck.sim4ai.com/api/v1/posts/post-1/shares', { headers }),
      env,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('post')
    expect(Array.isArray(body.shares)).toBe(true)
    expect((body.shares as unknown[]).length).toBe(1)
    expect((body.shares as Array<Record<string, unknown>>)[0]!.url).toBe(
      'https://deck.sim4ai.com/p/goodtoken123',
    )
  })

  it('GET /api/v1/posts/:id still returns { post }', async () => {
    const { env, headers } = await setup()
    const res = await worker.fetch(
      new Request('https://deck.sim4ai.com/api/v1/posts/post-1', { headers }),
      env,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { post: { id: string } }
    expect(body.post.id).toBe('post-1')
  })
})

describe('worker routing: rename slug on update', () => {
  const put = (env: DeckEnv, headers: Record<string, string>, body: Record<string, unknown>) =>
    worker.fetch(
      new Request('https://deck.sim4ai.com/api/v1/posts/post-1', {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      env,
    )

  it('PUT with a new slug renames the post URL', async () => {
    const { env, headers } = await setup()
    const res = await put(env, headers, { version: 1, slug: 'renamed' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { post: { slug: string; version: number } }
    expect(body.post.slug).toBe('renamed')
    expect(body.post.version).toBe(2)
  })
  it('PUT rejects a duplicate slug with 409 and a malformed slug with 400', async () => {
    const { db, env, headers } = await setup()
    db.posts.push({
      id: 'post-2', slug: 'taken', title: 'Taken', source_urls: JSON.stringify(['https://example.com/b']),
      discussion_urls: JSON.stringify([]), summary_url: null,
      summary_markdown: '# 摘要', excerpt: '摘要',
      tags: JSON.stringify([]), cover_url: null, visibility: 'public', version: 1,
      created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
    })
    const dup = await put(env, headers, { version: 1, slug: 'taken' })
    expect(dup.status).toBe(409)
    const bad = await put(env, headers, { version: 1, slug: '--anthropic' })
    expect(bad.status).toBe(400)
  })
})

describe('worker routing: dated public post URLs', () => {
  it('GET /pub/2026/12/hello serves the public post page', async () => {
    const { env } = await setup()
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/pub/2026/12/hello'), env)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Hello')
    expect(html).toContain('<h1>摘要</h1>')
    // Title row carries a copy button for the post's full canonical URL.
    expect(html).toContain('data-copy="https://deck.sim4ai.com/pub/2026/12/hello"')
    expect(html).toContain('COPY LINK / 复制链接')
  })

  it('301-redirects a mismatched yyyy/mm to the canonical dated URL', async () => {
    const { env } = await setup()
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/pub/2025/01/hello'), env)
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/pub/2026/12/hello')
  })

  it('404s for an unknown slug under a dated URL', async () => {
    const { env } = await setup()
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/pub/2026/12/nope'), env)
    expect(res.status).toBe(404)
  })

  it('404s for the legacy undated /pub/<slug> URL (no redirect, no fallback)', async () => {
    const { env } = await setup()
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/pub/hello'), env)
    expect(res.status).toBe(404)
    expect(res.headers.get('location')).toBeNull()
  })

  it('lets /pub/<yyyy>/<mm>/<slug>/edit fall through to the SPA shell (owner edit form)', async () => {
    const { env } = await setup()
    // The test env has no real ASSETS binding; stub it with a shell page.
    const spaEnv = {
      ...env,
      ASSETS: { fetch: async () => new Response('<!doctype html><html>deck</html>', { status: 200 }) },
    } as unknown as typeof env
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/pub/2026/12/hello/edit'), spaEnv)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('deck')
    // But a non-edit 4-segment /pub/ path still 404s.
    const bad = await worker.fetch(new Request('https://deck.sim4ai.com/pub/hello/edit'), env)
    expect(bad.status).toBe(404)
  })

  it('404s for a private post under /pub/ and for malformed dated paths', async () => {
    const { db, env } = await setup()
    db.posts.push({
      id: 'post-2', slug: 'secret', title: 'Secret', source_urls: JSON.stringify(['https://example.com/b']),
      discussion_urls: JSON.stringify([]), summary_url: null,
      summary_markdown: '# private', excerpt: 'private',
      tags: JSON.stringify([]), cover_url: null, visibility: 'private', version: 1,
      created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
    })
    const priv = await worker.fetch(new Request('https://deck.sim4ai.com/pub/2026/12/secret'), env)
    expect(priv.status).toBe(404)
    const extra = await worker.fetch(new Request('https://deck.sim4ai.com/pub/2026/12/hello/extra'), env)
    expect(extra.status).toBe(404)
  })
})
