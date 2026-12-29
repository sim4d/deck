import { describe, expect, it } from 'vitest'
import { mintPat } from '../src/worker/auth/pat.js'
import type { DeckEnv } from '../src/worker/d1.js'
import { handleMcp } from '../src/worker/routes/mcp.js'
import { MockD1 } from './mock-d1.js'
import { MockR2 } from './mock-r2.js'

async function authedEnv(scopes: ('posts:read' | 'posts:write')[], opts: { images?: boolean } = {}) {
  const db = new MockD1()
  const r2 = new MockR2()
  const env: DeckEnv = {
    DB: db,
    ASSETS: {} as DeckEnv['ASSETS'],
    ...(opts.images ? { IMAGES: r2 } : {}),
  }
  const { key } = await mintPat(env, 'test-agent', scopes, null)
  return { db, env, key, r2 }
}

function rpc(key: string, body: unknown) {
  return new Request('https://deck.sim4ai.com/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  })
}

describe('MCP endpoint', () => {
  it('rejects unauthenticated requests', async () => {
    const { env } = await authedEnv(['posts:read'])
    const res = await handleMcp(new Request('https://deck.sim4ai.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), env)
    expect(res.status).toBe(401)
  })
  it('answers initialize and lists only in-scope tools', async () => {
    const { env, key } = await authedEnv(['posts:read'])
    const init = await handleMcp(rpc(key, { jsonrpc: '2.0', method: 'initialize', params: { protocolVersion: '2025-06-18' }, id: 1 }), env)
    const initBody = (await init.json()) as Record<string, unknown>
    expect((initBody.result as Record<string, unknown>).serverInfo).toMatchObject({ name: 'deck', version: '0.1.0' })
    const list = await handleMcp(rpc(key, { jsonrpc: '2.0', method: 'tools/list', id: 2 }), env)
    const listBody = (await list.json()) as Record<string, unknown>
    const names = ((listBody.result as Record<string, unknown>).tools as { name: string }[]).map((t) => t.name)
    expect(names).toContain('post_list')
    expect(names).not.toContain('post_create') // read-scoped key must not see write tools
    expect(names).not.toContain('share_create') // owner-only
  })
  it('post_create via MCP stores the post and post_get returns it', async () => {
    const { env, key } = await authedEnv(['posts:read', 'posts:write'])
    const created = await handleMcp(rpc(key, {
      jsonrpc: '2.0', method: 'tools/call', id: 3,
      params: { name: 'post_create', arguments: { title: 'MCP post', source_urls: ['https://example.com/x'], summary_markdown: '中文摘要' } },
    }), env)
    const createdBody = (await created.json()) as Record<string, unknown>
    const structured = (createdBody.result as Record<string, unknown>).structuredContent as Record<string, unknown>
    const post = structured.post as Record<string, unknown>
    expect(post.title).toBe('MCP post')
    expect(post.slug).toBeTruthy()
    const got = await handleMcp(rpc(key, {
      jsonrpc: '2.0', method: 'tools/call', id: 4, params: { name: 'post_get', arguments: { id: post.id } },
    }), env)
    const gotBody = (await got.json()) as Record<string, unknown>
    expect(((gotBody.result as Record<string, unknown>).structuredContent as Record<string, unknown>).post).toMatchObject({ title: 'MCP post' })
  })
  it('post_create with image_base64 stores the picture and sets cover_url', async () => {
    const { env, key, r2 } = await authedEnv(['posts:read', 'posts:write'], { images: true })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02])
    const res = await handleMcp(rpc(key, {
      jsonrpc: '2.0', method: 'tools/call', id: 5,
      params: { name: 'post_create', arguments: { title: 'Picture post', image_base64: png.toString('base64'), image_mime: 'image/png' } },
    }), env)
    const body = (await res.json()) as Record<string, unknown>
    const result = body.result as Record<string, unknown>
    expect(result.isError).toBeUndefined()
    const post = (result.structuredContent as Record<string, unknown>).post as Record<string, unknown>
    expect(post.title).toBe('Picture post')
    expect(post.source_urls).toEqual([])
    expect(String(post.cover_url)).toMatch(/^https:\/\/deck\.sim4ai\.com\/img\/img\/.*\.png$/)
    expect(r2.objects.size).toBe(1)
  })
  it('post_create with neither source_urls nor an image fails validation', async () => {
    const { env, key, db } = await authedEnv(['posts:read', 'posts:write'])
    const res = await handleMcp(rpc(key, {
      jsonrpc: '2.0', method: 'tools/call', id: 6,
      params: { name: 'post_create', arguments: { title: 'Empty post' } },
    }), env)
    const body = (await res.json()) as Record<string, unknown>
    const result = body.result as Record<string, unknown>
    expect(result.isError).toBe(true)
    const text = (result.content as Array<{ text: string }>)[0]!.text
    expect(text).toMatch(/at least one source URL or a picture/i)
    expect(db.posts).toHaveLength(0)
  })
  it('post_create with an image returns a clear error when R2 is unbound', async () => {
    const { env, key } = await authedEnv(['posts:read', 'posts:write'])
    const res = await handleMcp(rpc(key, {
      jsonrpc: '2.0', method: 'tools/call', id: 7,
      params: { name: 'post_create', arguments: { title: 'No bucket', image_base64: 'iVBORw0K', image_mime: 'image/png' } },
    }), env)
    const body = (await res.json()) as Record<string, unknown>
    const result = body.result as Record<string, unknown>
    expect(result.isError).toBe(true)
    expect((result.content as Array<{ text: string }>)[0]!.text).toContain('deck-images')
  })
  it('post_update with image_base64 replaces or sets cover_url', async () => {
    const { env, key, r2 } = await authedEnv(['posts:read', 'posts:write'], { images: true })
    const created = await handleMcp(rpc(key, {
      jsonrpc: '2.0', method: 'tools/call', id: 8,
      params: { name: 'post_create', arguments: { title: 'Text post', source_urls: ['https://example.com/a'] } },
    }), env)
    const createdBody = (await created.json()) as Record<string, unknown>
    const post = ((createdBody.result as Record<string, unknown>).structuredContent as Record<string, unknown>).post as Record<string, unknown>
    const updated = await handleMcp(rpc(key, {
      jsonrpc: '2.0', method: 'tools/call', id: 9,
      params: { name: 'post_update', arguments: { id: post.id, version: post.version, image_base64: Buffer.from([1, 2, 3]).toString('base64'), image_mime: 'image/webp' } },
    }), env)
    const updatedBody = (await updated.json()) as Record<string, unknown>
    const result = updatedBody.result as Record<string, unknown>
    expect(result.isError).toBeUndefined()
    const updatedPost = (result.structuredContent as Record<string, unknown>).post as Record<string, unknown>
    expect(String(updatedPost.cover_url)).toMatch(/\/img\/img\/.*\.webp$/)
    expect(r2.objects.size).toBe(1)
  })
  it('returns a JSON-RPC error for unknown methods, not a crash', async () => {
    const { env, key } = await authedEnv(['posts:read'])
    const res = await handleMcp(rpc(key, { jsonrpc: '2.0', method: 'resources/list', id: 9 }), env)
    const body = (await res.json()) as Record<string, unknown>
    expect((body.error as Record<string, unknown>).code).toBe(-32601)
  })
})
