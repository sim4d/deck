import { describe, expect, it } from 'vitest'
import { mintPat, verifyPat } from '../src/worker/auth/pat.js'
import { handlePublicShare } from '../src/worker/routes/share.js'
import type { DeckEnv } from '../src/worker/d1.js'
import { MockD1 } from './mock-d1.js'

function envWith(db: MockD1): DeckEnv {
  return { DB: db, ASSETS: {} as DeckEnv['ASSETS'], DECK_OWNER_PASSWORD: 'test-secret' }
}

describe('PAT auth', () => {
  it('mints a key, verifies it, and never stores the full key', async () => {
    const db = new MockD1()
    const env = envWith(db)
    const { key, info } = await mintPat(env, 'Muse', ['posts:read', 'posts:write'], null)
    expect(key.startsWith('deck_pat_')).toBe(true)
    expect(db.apiKeys[0]!.key_hash).not.toContain(key)
    expect(db.apiKeys[0]!.key_hash).not.toContain(key.slice(9))
    expect(db.apiKeys[0]!.prefix).toBe(key.slice(0, 12))
    const verified = await verifyPat(env, key)
    expect(verified?.id).toBe(info.id)
    expect(verified?.scopes).toEqual(['posts:read', 'posts:write'])
  })
  it('rejects a wrong key and an expired key', async () => {
    const db = new MockD1()
    const env = envWith(db)
    const { key } = await mintPat(env, 'old', ['posts:read'], new Date(Date.now() - 1000).toISOString())
    expect(await verifyPat(env, key)).toBeNull()
    expect(await verifyPat(env, 'deck_pat_wrongwrongwrong')).toBeNull()
    expect(await verifyPat(env, 'not-a-deck-key')).toBeNull()
  })
  it('rejects a revoked key', async () => {
    const db = new MockD1()
    const env = envWith(db)
    const { key } = await mintPat(env, 'x', ['posts:read'], null)
    db.apiKeys[0]!.revoked_at = new Date().toISOString()
    expect(await verifyPat(env, key)).toBeNull()
  })
})

describe('public share route', () => {
  async function setup() {
    const db = new MockD1()
    const env = envWith(db)
    db.posts.push({
      id: 'post-1', slug: 'hello', title: 'Hello <script>', source_urls: JSON.stringify(['https://example.com/a']),
      discussion_urls: JSON.stringify(['https://news.ycombinator.com/item?id=1']), summary_url: null,
      summary_markdown: '# 摘要\n\nSecret summary.', excerpt: 'Secret summary.',
      tags: JSON.stringify([]), cover_url: null, visibility: 'private', version: 1,
      created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
    })
    db.posts.push({
      id: 'post-2', slug: 'other', title: 'Other post', source_urls: JSON.stringify(['https://example.com/b']),
      discussion_urls: JSON.stringify([]), summary_url: null, summary_markdown: 'OTHER SECRET',
      excerpt: 'OTHER SECRET', tags: JSON.stringify([]), cover_url: null, visibility: 'private', version: 1,
      created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
    })
    db.shares.push({ id: 's1', token: 'goodtoken123', post_id: 'post-1', created_at: '2026-12-28T00:00:00.000Z', expires_at: null, revoked_at: null })
    db.shares.push({ id: 's2', token: 'expiredtoken', post_id: 'post-1', created_at: '2026-12-28T00:00:00.000Z', expires_at: '2026-01-01T00:00:00.000Z', revoked_at: null })
    return { db, env }
  }

  it('serves the one shared post, escaped, and no other post', async () => {
    const { env } = await setup()
    const res = await handlePublicShare(new Request('https://deck.sim4ai.com/p/goodtoken123'), env, 'goodtoken123')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Secret summary')
    expect(html).not.toContain('OTHER SECRET')
    expect(html).not.toContain('<script>alert')
    expect(html).not.toContain('onerror=')
    expect(html).toContain('&lt;script&gt;')
    expect(html.match(/<script>/g)?.length).toBe(1)
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
  })
  it('returns the same minimal 404 for unknown and expired tokens', async () => {
    const { env } = await setup()
    const unknown = await handlePublicShare(new Request('https://deck.sim4ai.com/p/nope'), env, 'nope')
    const expired = await handlePublicShare(new Request('https://deck.sim4ai.com/p/expiredtoken'), env, 'expiredtoken')
    expect(unknown.status).toBe(404)
    expect(expired.status).toBe(404)
    expect(await unknown.text()).toBe(await expired.text())
  })
})
