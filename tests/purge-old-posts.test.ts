import { describe, expect, it } from 'vitest'
import { mintPat } from '../src/worker/auth/pat.js'
import type { DeckEnv } from '../src/worker/d1.js'
import { coverKeyFromUrl, deleteImage } from '../src/worker/images.js'
import { handleMcp } from '../src/worker/routes/mcp.js'
import { MockD1, type Row } from './mock-d1.js'
import { MockR2 } from './mock-r2.js'

const ORIGIN = 'https://deck.sim4ai.com'
const TICKET_PREFIX = 'city-morning-beijing-'
const BRIEFING_PREFIX = 'trend-briefing-'

function seedPost(db: MockD1, overrides: Partial<Row> & { id: string; slug: string }) {
  const now = '2026-01-01T00:00:00.000Z'
  db.posts.push({
    title: overrides.slug,
    source_urls: '[]',
    discussion_urls: '[]',
    summary_url: null,
    summary_markdown: '',
    excerpt: '',
    tags: '[]',
    cover_url: null,
    visibility: 'private',
    version: 2,
    created_at: now,
    updated_at: now,
    deleted_at: null,
    ...overrides,
  })
}

async function setup(opts: { images?: boolean } = {}) {
  const db = new MockD1()
  const r2 = new MockR2()
  const env: DeckEnv = {
    DB: db,
    ASSETS: {} as DeckEnv['ASSETS'],
    ...(opts.images === false ? {} : { IMAGES: r2 }),
  }
  const { key } = await mintPat(env, 'ticket-cron', ['posts:read', 'posts:write'], null)
  const { key: readKey } = await mintPat(env, 'reader', ['posts:read'], null)
  return { db, env, r2, key, readKey }
}

function rpc(key: string, body: unknown) {
  return new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  })
}

async function callPurge(env: DeckEnv, key: string, args: Record<string, unknown> = {}) {
  const res = await handleMcp(rpc(key, {
    jsonrpc: '2.0', method: 'tools/call', id: 1,
    params: { name: 'purge_old_posts', arguments: args },
  }), env)
  const body = (await res.json()) as { result: Record<string, unknown> }
  return body.result
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString()
}

describe('coverKeyFromUrl / deleteImage', () => {
  it('extracts the R2 key only from deck-hosted cover URLs', () => {
    expect(coverKeyFromUrl(`${ORIGIN}/img/img/abc.webp`, ORIGIN)).toBe('img/abc.webp')
    expect(coverKeyFromUrl(`${ORIGIN}/img/`, ORIGIN)).toBeNull()
    expect(coverKeyFromUrl('', ORIGIN)).toBeNull()
    expect(coverKeyFromUrl('https://cdn.example.com/img/img/abc.webp', ORIGIN)).toBeNull()
    expect(coverKeyFromUrl(`https://other.example/img/abc.webp`, ORIGIN)).toBeNull()
  })

  it('returns false when there is no owned key or no R2 binding, and never deletes external URLs', async () => {
    const { env, r2, db } = await setup()
    seedPost(db, { id: 'p1', slug: 'x', cover_url: 'https://cdn.example.com/a.png' })
    await expect(deleteImage(env, 'https://cdn.example.com/a.png', ORIGIN)).resolves.toBe(false)
    expect(r2.deleteCalls).toEqual([])

    const unbound: DeckEnv = { DB: db, ASSETS: {} as DeckEnv['ASSETS'] }
    await expect(deleteImage(unbound, `${ORIGIN}/img/img/a.png`, ORIGIN)).resolves.toBe(false)
  })
})

describe('MCP purge_old_posts', () => {
  it('permanently deletes an old soft-deleted ticket and its R2 cover, plus share links', async () => {
    const { db, env, r2, key } = await setup()
    const coverUrl = `${ORIGIN}/img/img/11111111-1111-1111-1111-111111111111.webp`
    const coverKey = 'img/11111111-1111-1111-1111-111111111111.webp'
    await r2.put(coverKey, new Uint8Array([1, 2, 3]))
    seedPost(db, { id: 'old-ticket', slug: 'city-morning-beijing-2026-01-01', cover_url: coverUrl, deleted_at: daysAgo(45) })
    db.shares.push({ id: 'sh1', token: 'tok', post_id: 'old-ticket', created_at: daysAgo(50), expires_at: null, revoked_at: null })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toMatchObject({
      count: 1,
      purged: [{ id: 'old-ticket', slug: 'city-morning-beijing-2026-01-01', cover_deleted: true }],
    })
    expect(db.posts).toHaveLength(0)
    expect(db.shares).toHaveLength(0)
    expect(r2.deleteCalls).toEqual([coverKey])
    expect(r2.objects.has(coverKey)).toBe(false)
  })

  it('does not purge a soft-deleted ticket newer than the grace period', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/22222222-2222-2222-2222-222222222222.webp'
    await r2.put(coverKey, new Uint8Array([1]))
    seedPost(db, { id: 'new-ticket', slug: 'city-morning-beijing-2026-02-01', cover_url: `${ORIGIN}/img/${coverKey}`, deleted_at: daysAgo(5) })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX })
    expect(result.structuredContent).toEqual({ purged: [], count: 0 })
    expect(db.posts).toHaveLength(1)
    expect(r2.deleteCalls).toEqual([])
    expect(r2.objects.has(coverKey)).toBe(true)
  })

  it('does not purge a live ticket even if it is old', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/33333333-3333-3333-3333-333333333333.webp'
    await r2.put(coverKey, new Uint8Array([1]))
    seedPost(db, { id: 'live-ticket', slug: 'city-morning-beijing-2025-01-01', cover_url: `${ORIGIN}/img/${coverKey}`, created_at: daysAgo(400), deleted_at: null })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX, days: 0 })
    expect(result.structuredContent).toEqual({ purged: [], count: 0 })
    expect(db.posts).toHaveLength(1)
    expect(r2.deleteCalls).toEqual([])
  })

  it('does not purge a soft-deleted post with a non-matching prefix even if old', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/44444444-4444-4444-4444-444444444444.png'
    await r2.put(coverKey, new Uint8Array([1]))
    seedPost(db, { id: 'essay', slug: 'the-bitter-lesson-of-biology', cover_url: `${ORIGIN}/img/${coverKey}`, deleted_at: daysAgo(400) })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX, days: 0 })
    expect(result.structuredContent).toEqual({ purged: [], count: 0 })
    expect(db.posts).toHaveLength(1)
    expect(r2.deleteCalls).toEqual([])
  })

  it('purging trend-briefing- purges a briefing and its cover but not a ticket', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/55555555-5555-5555-5555-555555555555.webp'
    await r2.put(coverKey, new Uint8Array([1]))
    seedPost(db, { id: 'old-briefing', slug: 'trend-briefing-2026-01-01', cover_url: `${ORIGIN}/img/${coverKey}`, deleted_at: daysAgo(45) })
    seedPost(db, { id: 'old-ticket', slug: 'city-morning-beijing-2026-01-01', deleted_at: daysAgo(45) })

    const result = await callPurge(env, key, { prefix: BRIEFING_PREFIX })
    expect(result.structuredContent).toMatchObject({
      count: 1,
      purged: [{ id: 'old-briefing', slug: 'trend-briefing-2026-01-01', cover_deleted: true }],
    })
    expect(db.posts.map((p) => p.id)).toEqual(['old-ticket'])
    expect(r2.deleteCalls).toEqual([coverKey])
  })

  it('purging city-morning-beijing- purges a ticket but not a briefing', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/66666666-6666-6666-6666-666666666666.webp'
    await r2.put(coverKey, new Uint8Array([1]))
    seedPost(db, { id: 'old-ticket', slug: 'city-morning-beijing-2026-01-01', cover_url: `${ORIGIN}/img/${coverKey}`, deleted_at: daysAgo(45) })
    seedPost(db, { id: 'old-briefing', slug: 'trend-briefing-2026-01-01', deleted_at: daysAgo(45) })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX })
    expect(result.structuredContent).toMatchObject({
      count: 1,
      purged: [{ id: 'old-ticket', slug: 'city-morning-beijing-2026-01-01', cover_deleted: true }],
    })
    expect(db.posts.map((p) => p.id)).toEqual(['old-briefing'])
    expect(r2.deleteCalls).toEqual([coverKey])
  })

  it('purges a soft-deleted post with no cover_url without touching R2', async () => {
    const { db, env, r2, key } = await setup()
    seedPost(db, { id: 'no-cover', slug: 'city-morning-beijing-2026-01-02', cover_url: null, deleted_at: daysAgo(60) })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX })
    expect(result.structuredContent).toMatchObject({
      count: 1,
      purged: [{ id: 'no-cover', slug: 'city-morning-beijing-2026-01-02', cover_deleted: false }],
    })
    expect(db.posts).toHaveLength(0)
    expect(r2.deleteCalls).toEqual([])
  })

  it('purges a soft-deleted post with an external cover_url without touching R2', async () => {
    const { db, env, r2, key } = await setup()
    seedPost(db, { id: 'ext-cover', slug: 'city-morning-beijing-2026-01-03', cover_url: 'https://cdn.example.com/img/img/outside.png', deleted_at: daysAgo(60) })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX })
    expect(result.structuredContent).toMatchObject({
      count: 1,
      purged: [{ id: 'ext-cover', slug: 'city-morning-beijing-2026-01-03', cover_deleted: false }],
    })
    expect(db.posts).toHaveLength(0)
    expect(r2.deleteCalls).toEqual([])
  })

  it('still deletes the row and continues when an R2 delete throws', async () => {
    const { db, env, r2, key } = await setup()
    const badKey = 'img/55555555-5555-5555-5555-555555555555.webp'
    const goodKey = 'img/66666666-6666-6666-6666-666666666666.webp'
    await r2.put(badKey, new Uint8Array([1]))
    await r2.put(goodKey, new Uint8Array([2]))
    r2.failDeleteKeys.add(badKey)
    seedPost(db, { id: 'bad-ticket', slug: 'city-morning-beijing-2026-01-04', cover_url: `${ORIGIN}/img/${badKey}`, deleted_at: daysAgo(50) })
    seedPost(db, { id: 'good-ticket', slug: 'city-morning-beijing-2026-01-05', cover_url: `${ORIGIN}/img/${goodKey}`, deleted_at: daysAgo(40) })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX })
    const structured = result.structuredContent as { count: number; purged: Array<Record<string, unknown>> }
    expect(structured.count).toBe(2)
    expect(structured.purged).toHaveLength(2)
    const bad = structured.purged.find((p) => p.id === 'bad-ticket')!
    const good = structured.purged.find((p) => p.id === 'good-ticket')!
    expect(bad).toMatchObject({ cover_deleted: false })
    expect(String(bad.cover_error)).toContain('mock R2 delete failed')
    expect(good).toMatchObject({ cover_deleted: true })
    expect(good.cover_error).toBeUndefined()
    expect(db.posts).toHaveLength(0)
    expect(r2.deleteCalls).toEqual([badKey, goodKey])
    expect(r2.objects.has(goodKey)).toBe(false)
  })

  it('days = 0 purges a ticket soft-deleted moments ago', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/77777777-7777-7777-7777-777777777777.webp'
    await r2.put(coverKey, new Uint8Array([1]))
    // Seed a second in the past: seeding with exactly `new Date()` races the
    // purge cutoff computed a moment later (same millisecond => `deleted_at < cutoff` is false).
    seedPost(db, { id: 'just-deleted', slug: 'city-morning-beijing-2026-02-02', cover_url: `${ORIGIN}/img/${coverKey}`, deleted_at: new Date(Date.now() - 1000).toISOString() })

    const result = await callPurge(env, key, { prefix: TICKET_PREFIX, days: 0 })
    expect(result.structuredContent).toMatchObject({
      count: 1,
      purged: [{ id: 'just-deleted', cover_deleted: true }],
    })
    expect(db.posts).toHaveLength(0)
    expect(r2.deleteCalls).toEqual([coverKey])
  })

  it('treats negative or non-finite days as the 30-day default', async () => {
    const { db, env, key } = await setup()
    seedPost(db, { id: 'recent', slug: 'city-morning-beijing-2026-02-03', deleted_at: daysAgo(10) })
    const result = await callPurge(env, key, { prefix: TICKET_PREFIX, days: -5 })
    expect(result.structuredContent).toEqual({ purged: [], count: 0 })
    expect(db.posts).toHaveLength(1)
  })

  it('rejects a missing prefix and purges nothing', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/88888888-8888-8888-8888-888888888888.webp'
    await r2.put(coverKey, new Uint8Array([1]))
    seedPost(db, { id: 'old-ticket', slug: 'city-morning-beijing-2026-01-01', cover_url: `${ORIGIN}/img/${coverKey}`, deleted_at: daysAgo(45) })

    const result = await callPurge(env, key, { days: 0 })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('prefix is required')
    expect(db.posts).toHaveLength(1)
    expect(r2.deleteCalls).toEqual([])
  })

  it('rejects invalid prefixes and purges nothing', async () => {
    const { db, env, r2, key } = await setup()
    const coverKey = 'img/99999999-9999-9999-9999-999999999999.webp'
    await r2.put(coverKey, new Uint8Array([1]))
    seedPost(db, { id: 'old-ticket', slug: 'city-morning-beijing-2026-01-01', cover_url: `${ORIGIN}/img/${coverKey}`, deleted_at: daysAgo(45) })
    seedPost(db, { id: 'old-briefing', slug: 'trend-briefing-2026-01-01', deleted_at: daysAgo(45) })

    for (const prefix of ['', '%', 'city-morning-beijing-%', 'City-Morning', 'trend_briefing']) {
      const result = await callPurge(env, key, { prefix, days: 0 })
      expect(result.isError).toBe(true)
      expect(JSON.stringify(result.content)).toContain('prefix is required')
      expect(db.posts).toHaveLength(2)
      expect(r2.deleteCalls).toEqual([])
    }
  })

  it('is listed with posts:write scope and the old tool name is gone', async () => {
    const { env, key, readKey } = await setup()
    const writeList = await handleMcp(rpc(key, { jsonrpc: '2.0', method: 'tools/list', id: 1 }), env)
    const writeBody = (await writeList.json()) as { result: { tools: Array<{ name: string; description: string }> } }
    const tool = writeBody.result.tools.find((t) => t.name === 'purge_old_posts')
    expect(tool).toBeTruthy()
    expect(tool!.description).toContain('prefix')
    expect(writeBody.result.tools.map((t) => t.name)).not.toContain('purge_old_tickets')

    const readList = await handleMcp(rpc(readKey, { jsonrpc: '2.0', method: 'tools/list', id: 2 }), env)
    const readBody = (await readList.json()) as { result: { tools: Array<{ name: string }> } }
    expect(readBody.result.tools.map((t) => t.name)).not.toContain('purge_old_posts')

    const forbidden = await callPurge(env, readKey, { prefix: TICKET_PREFIX })
    expect(forbidden.isError).toBe(true)
  })
})
