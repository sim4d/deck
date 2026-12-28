import { describe, expect, it } from 'vitest'
import { mintPat } from '../src/worker/auth/pat.js'
import type { DeckEnv } from '../src/worker/d1.js'
import { handleMcp } from '../src/worker/routes/mcp.js'
import { MockD1 } from './mock-d1.js'

async function authedEnv(scopes: ('posts:read' | 'posts:write')[]) {
  const db = new MockD1()
  const env: DeckEnv = { DB: db, ASSETS: {} as DeckEnv['ASSETS'] }
  const { key } = await mintPat(env, 'test-agent', scopes, null)
  return { db, env, key }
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
  it('returns a JSON-RPC error for unknown methods, not a crash', async () => {
    const { env, key } = await authedEnv(['posts:read'])
    const res = await handleMcp(rpc(key, { jsonrpc: '2.0', method: 'resources/list', id: 9 }), env)
    const body = (await res.json()) as Record<string, unknown>
    expect((body.error as Record<string, unknown>).code).toBe(-32601)
  })
})
