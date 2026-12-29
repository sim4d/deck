import { describe, expect, it } from 'vitest'
import worker from '../src/worker/index.js'
import { mintPat } from '../src/worker/auth/pat.js'
import type { DeckEnv } from '../src/worker/d1.js'
import { MockD1 } from './mock-d1.js'
import { MockR2 } from './mock-r2.js'

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

async function setup(withR2 = true) {
  const db = new MockD1()
  const r2 = new MockR2()
  const env: DeckEnv = {
    DB: db,
    ASSETS: {} as DeckEnv['ASSETS'],
    ...(withR2 ? { IMAGES: r2 } : {}),
  }
  const { key } = await mintPat(env, 'test', ['posts:read', 'posts:write'], null)
  const headers = { Authorization: `Bearer ${key}` }
  function upload(bytes: Uint8Array, type: string, filename = 'picture.png') {
    const form = new FormData()
    form.append('file', new Blob([bytes], { type }), filename)
    return worker.fetch(
      new Request('https://deck.sim4ai.com/api/v1/uploads', { method: 'POST', headers, body: form }),
      env,
    )
  }
  return { db, r2, env, headers, upload }
}

describe('POST /api/v1/uploads', () => {
  it('stores a valid image and returns its URL and key', async () => {
    const { r2, env, upload } = await setup()
    const res = await upload(PNG_BYTES, 'image/png')
    expect(res.status).toBe(201)
    const body = (await res.json()) as { url: string; key: string }
    expect(body.key).toMatch(/^img\/[0-9a-f-]+\.png$/)
    expect(body.url).toBe(`https://deck.sim4ai.com/img/${body.key}`)
    expect(r2.objects.has(body.key)).toBe(true)
    expect(r2.objects.get(body.key)!.contentType).toBe('image/png')
  })
  it('accepts a JSON base64 payload as well', async () => {
    const { env, headers } = await setup()
    const res = await worker.fetch(
      new Request('https://deck.sim4ai.com/api/v1/uploads', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ image_base64: Buffer.from(PNG_BYTES).toString('base64'), mime: 'image/png' }),
      }),
      env,
    )
    expect(res.status).toBe(201)
    const body = (await res.json()) as { url: string; key: string }
    expect(body.key).toMatch(/^img\/.*\.png$/)
  })
  it('rejects a non-image mime type', async () => {
    const { upload } = await setup()
    const res = await upload(new TextEncoder().encode('not an image'), 'text/plain', 'notes.txt')
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('image')
  })
  it('rejects a file over 10 MB', async () => {
    const { upload } = await setup()
    const res = await upload(new Uint8Array(10 * 1024 * 1024 + 1), 'image/png')
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('10 MB')
  })
  it('returns 503 when the R2 binding is absent', async () => {
    const { upload } = await setup(false)
    const res = await upload(PNG_BYTES, 'image/png')
    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('deck-images')
  })
  it('requires authentication', async () => {
    const { env } = await setup()
    const form = new FormData()
    form.append('file', new Blob([PNG_BYTES], { type: 'image/png' }), 'picture.png')
    const res = await worker.fetch(
      new Request('https://deck.sim4ai.com/api/v1/uploads', { method: 'POST', body: form }),
      env,
    )
    expect(res.status).toBe(401)
  })
})

describe('GET /img/<key>', () => {
  it('returns the stored bytes with the stored content-type and immutable caching', async () => {
    const { env, upload } = await setup()
    const uploaded = (await (await upload(PNG_BYTES, 'image/png')).json()) as { url: string; key: string }
    const res = await worker.fetch(new Request(uploaded.url), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG_BYTES)
  })
  it('returns 404 for an unknown key', async () => {
    const { env } = await setup()
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/img/img/missing.png'), env)
    expect(res.status).toBe(404)
  })
  it('returns 404 when the R2 binding is absent', async () => {
    const { env } = await setup(false)
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/img/img/any.png'), env)
    expect(res.status).toBe(404)
  })
})
