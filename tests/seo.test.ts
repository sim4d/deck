import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import worker from '../src/worker/index.js'
import { mintPat } from '../src/worker/auth/pat.js'
import type { DeckEnv } from '../src/worker/d1.js'
import { handleListPage, injectSsr } from '../src/worker/routes/home.js'
import { handlePublicPost, handlePublicShare, HOME_DESCRIPTION, metaDescription, renderPostPage } from '../src/worker/routes/share.js'
import { handleRobots, handleSitemap } from '../src/worker/routes/seo.js'
import type { Post } from '../src/shared/types.js'
import { MockD1 } from './mock-d1.js'

function postRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'post-1',
    slug: 'public-post',
    title: 'Public post',
    source_urls: JSON.stringify(['https://example.com/article']),
    discussion_urls: JSON.stringify([]),
    summary_url: null,
    summary_markdown: '### 第一节\n\n这是**摘要**正文。\n\n### 第二节\n\n更多内容。',
    excerpt: '这是摘要正文。',
    tags: JSON.stringify(['ai']),
    cover_url: null,
    visibility: 'public',
    version: 1,
    created_at: '2026-12-28T00:00:00.000Z',
    updated_at: '2026-12-29T00:00:00.000Z',
    deleted_at: null,
    ...overrides,
  }
}

function setup() {
  const db = new MockD1()
  const env: DeckEnv = { DB: db, ASSETS: {} as DeckEnv['ASSETS'] }
  return { db, env }
}

describe('metaDescription helper', () => {
  it('uses the excerpt, truncated to ~160 chars', () => {
    expect(metaDescription({ excerpt: 'Short excerpt.', summary_markdown: 'ignored' })).toBe('Short excerpt.')
    const long = 'a'.repeat(300)
    const out = metaDescription({ excerpt: long, summary_markdown: '' })
    expect(Array.from(out)).toHaveLength(160)
    expect(out.endsWith('…')).toBe(true)
  })
  it('falls back to plain-text summary markdown stripped of marks', () => {
    const out = metaDescription({
      excerpt: '',
      summary_markdown: '### 核心主旨\n\n这是**加粗**和[链接](https://example.com)文字。\n\n- 列表项',
    })
    expect(out).toContain('核心主旨')
    expect(out).toContain('这是加粗和链接文字')
    expect(out).not.toContain('###')
    expect(out).not.toContain('**')
    expect(out).not.toContain('https://example.com')
  })
  it('falls back to the homepage description when both are empty', () => {
    expect(metaDescription({ excerpt: '', summary_markdown: '' })).toBe(HOME_DESCRIPTION)
  })
})

describe('indexable public post vs noindex share link', () => {
  it('public /pub/ page is indexable: no noindex header/meta, canonical, OG/twitter, right title, one H1', async () => {
    const { db, env } = setup()
    db.posts.push(postRow())
    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/public-post'), env, '2026', '12', 'public-post')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(res.headers.get('x-robots-tag')).toBeNull()
    expect(html).not.toContain('noindex')
    expect(html).toContain('<link rel="canonical" href="https://deck.sim4ai.com/pub/2026/12/public-post">')
    expect(html).toContain('<meta name="description" content="这是摘要正文。">')
    expect(html).toContain('<meta property="og:url" content="https://deck.sim4ai.com/pub/2026/12/public-post">')
    // No cover → the default site-logo og:image (Phase 5); twitter card stays summary.
    expect(html).toContain('<meta property="og:image" content="https://deck.sim4ai.com/icon.svg">')
    expect(html).toContain('<meta name="twitter:card" content="summary">')
    expect(html).toContain('<meta name="twitter:title" content="Public post">')
    expect(html).toContain('<meta name="twitter:description" content="这是摘要正文。">')
    expect(html).toContain('<title>Public post — Simford 的杂货铺</title>')
    expect(html).not.toContain('— Deck</title>')
    // ### sections render as h2; the only h1 is the post title.
    expect(html).toContain('<h2>第一节</h2>')
    expect(html.match(/<h1[ >]/g)?.length).toBe(1)
    expect(html).toContain('<h1>Public post</h1>')
    // Cross-link footer present.
    expect(html).toContain('class="site-footer"')
    expect(html).toContain('href="https://sim4ai.com/"')
    expect(html).toContain('更多技术文章：Sim4ai.com')
  })

  it('adds og:image and summary_large_image only when cover_url is set', async () => {
    const { db, env } = setup()
    db.posts.push(postRow({ cover_url: 'https://deck.sim4ai.com/img/img/cover.webp' }))
    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/public-post'), env, '2026', '12', 'public-post')
    const html = await res.text()
    expect(html).toContain('<meta property="og:image" content="https://deck.sim4ai.com/img/img/cover.webp">')
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">')
  })

  it('escapes meta values', async () => {
    const { db, env } = setup()
    db.posts.push(postRow({ title: 'A <script> "title"', excerpt: 'Tom & "Jerry" <b>' }))
    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/public-post'), env, '2026', '12', 'public-post')
    const html = await res.text()
    expect(html).toContain('<meta name="description" content="Tom &amp; &quot;Jerry&quot; &lt;b&gt;">')
    expect(html).toContain('<title>A &lt;script&gt; &quot;title&quot; — Simford 的杂货铺</title>')
    expect(html).not.toContain('<script>alert')
  })

  it('share /p/:token stays noindex but still carries description/canonical/OG/twitter tags', async () => {
    const { db, env } = setup()
    db.posts.push(postRow({ id: 'priv-1', slug: 'private-post', title: 'Private post', visibility: 'private' }))
    db.shares.push({ id: 's1', token: 'tok123', post_id: 'priv-1', created_at: '2026-12-28T00:00:00.000Z', expires_at: null, revoked_at: null })
    const res = await handlePublicShare(new Request('https://deck.sim4ai.com/p/tok123'), env, 'tok123')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">')
    expect(html).toContain('<link rel="canonical" href="https://deck.sim4ai.com/p/tok123">')
    expect(html).toContain('<meta property="og:url" content="https://deck.sim4ai.com/p/tok123">')
    expect(html).toContain('<meta name="description" content="这是摘要正文。">')
    expect(html).toContain('<meta name="twitter:card" content="summary">')
    expect(html).toContain('<title>Private post — Simford 的杂货铺</title>')
  })

  it('301 redirect for a mismatched date is not marked noindex', async () => {
    const { db, env } = setup()
    db.posts.push(postRow())
    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2025/01/public-post'), env, '2025', '01', 'public-post')
    expect(res.status).toBe(301)
    expect(res.headers.get('x-robots-tag')).toBeNull()
    expect(res.headers.get('location')).toBe('/pub/2026/12/public-post')
  })

  it('renderPostPage defaults to noindex when indexable is omitted', () => {
    const post: Post = {
      id: 'x', slug: 'x', title: 'X', source_urls: [], discussion_urls: [], summary_url: null,
      summary_markdown: '### Section', excerpt: '', tags: [], cover_url: null, visibility: 'private',
      version: 1, created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z',
    }
    const html = renderPostPage(post, { canonicalUrl: 'https://deck.sim4ai.com/p/x' })
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">')
  })
})

describe('related posts on the public post page', () => {
  it('lists up to 3 other public posts (most recent) and excludes current/private/deleted', async () => {
    const { db, env } = setup()
    db.posts.push(postRow({ id: 'cur', slug: 'current-post', created_at: '2026-12-30T00:00:00.000Z' }))
    db.posts.push(postRow({ id: 'p2', slug: 'p2-post', title: 'P2 title', created_at: '2026-12-29T00:00:00.000Z' }))
    db.posts.push(postRow({ id: 'p3', slug: 'p3-post', title: 'P3 title', created_at: '2026-12-28T00:00:00.000Z' }))
    db.posts.push(postRow({ id: 'p4', slug: 'p4-post', title: 'P4 title', created_at: '2026-12-27T00:00:00.000Z' }))
    db.posts.push(postRow({ id: 'p5', slug: 'p5-post', title: 'P5 title', created_at: '2026-12-26T00:00:00.000Z' }))
    db.posts.push(postRow({ id: 'priv', slug: 'secret', title: 'Secret', visibility: 'private', created_at: '2026-12-31T00:00:00.000Z' }))
    db.posts.push(postRow({ id: 'del', slug: 'deleted-post', title: 'Deleted', deleted_at: '2026-12-31T00:00:00.000Z', created_at: '2026-12-31T00:00:00.000Z' }))

    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/current-post'), env, '2026', '12', 'current-post')
    const html = await res.text()
    expect(html).toContain('更多文章 / MORE FROM THE DECK')
    expect(html).toContain('<a href="/pub/2026/12/p2-post">P2 title</a>')
    expect(html).toContain('<a href="/pub/2026/12/p3-post">P3 title</a>')
    expect(html).toContain('<a href="/pub/2026/12/p4-post">P4 title</a>')
    expect(html).not.toContain('/pub/2026/12/p5-post')
    expect(html).not.toContain('Secret')
    expect(html).not.toContain('/pub/2026/12/secret')
    expect(html).not.toContain('Deleted')
    const relatedSection = html.slice(html.indexOf('class="related-posts"'), html.indexOf('class="site-footer"'))
    expect(relatedSection).not.toContain('current-post')
  })
})

describe('sitemap.xml and robots.txt', () => {
  function envWithAssets() {
    const { db, env } = setup()
    const assets = { fetch: async () => new Response('SPA SHELL', { status: 200 }) }
    return { db, env: { ...env, ASSETS: assets } as DeckEnv }
  }

  it('GET /sitemap.xml lists only public, non-deleted posts with dated canonical URLs', async () => {
    const { db, env } = envWithAssets()
    db.posts.push(postRow({ id: 'a', slug: 'first-post', created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-05T10:00:00.000Z' }))
    db.posts.push(postRow({ id: 'b', slug: 'second-post', created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z' }))
    db.posts.push(postRow({ id: 'c', slug: 'private-one', visibility: 'private' }))
    db.posts.push(postRow({ id: 'd', slug: 'deleted-one', deleted_at: '2026-12-29T00:00:00.000Z' }))

    const res = await worker.fetch(new Request('https://deck.sim4ai.com/sitemap.xml'), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/xml')
    const xml = await res.text()
    expect(xml).toContain('<loc>https://deck.sim4ai.com/</loc>')
    expect(xml).toContain('<loc>https://deck.sim4ai.com/archive</loc>')
    expect(xml).toContain('<loc>https://deck.sim4ai.com/pub/2026/12/first-post</loc>')
    expect(xml).toContain('<loc>https://deck.sim4ai.com/pub/2026/12/second-post</loc>')
    expect(xml).toContain('<lastmod>2026-12-05</lastmod>')
    expect(xml).not.toContain('private-one')
    expect(xml).not.toContain('deleted-one')
    expect(xml).not.toContain('SPA SHELL')
  })

  it('GET /robots.txt allows public pages, disallows private/API paths and points to the sitemap', async () => {
    const { env } = envWithAssets()
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/robots.txt'), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/plain')
    const text = await res.text()
    expect(text).toContain('User-agent: *')
    expect(text).toContain('Allow: /pub/')
    expect(text).toContain('Disallow: /api/')
    expect(text).toContain('Disallow: /p/')
    expect(text).toContain('Disallow: /new')
    expect(text).toContain('Disallow: /settings')
    expect(text).toContain('Sitemap: https://deck.sim4ai.com/sitemap.xml')
    expect(text).not.toContain('SPA SHELL')
  })

  it('handles sitemap/robots directly and returns empty sitemap with no posts', async () => {
    const { env } = setup()
    const sm = await handleSitemap(env)
    const xml = await sm.text()
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('https://deck.sim4ai.com/')
    expect(xml).not.toContain('/pub/')
    const robots = await handleRobots()
    expect(await robots.text()).toBe(
      'User-agent: *\nAllow: /\nAllow: /pub/\nDisallow: /api/\nDisallow: /p/\nDisallow: /new\nDisallow: /settings\nSitemap: https://deck.sim4ai.com/sitemap.xml\n',
    )
  })
})

describe('SPA/home metadata and cross-link hooks', () => {
  const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8')
  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

  it('index.html carries homepage description, OG and twitter card meta', () => {
    expect(indexHtml).toContain('<meta name="description" content="有趣的文章与视频，各配一篇中文摘要。AI 新闻永不停歇，但信号藏在结构里。" />')
    expect(indexHtml).toContain('<meta property="og:title" content="Simford 的杂货铺" />')
    expect(indexHtml).toContain('<meta property="og:type" content="website" />')
    expect(indexHtml).toContain('<meta property="og:url" content="https://deck.sim4ai.com/" />')
    expect(indexHtml).toContain('<meta name="twitter:card" content="summary" />')
  })

  it('App sets per-view document.title, brand is h1 only on home, links to sim4ai.com and related posts', () => {
    expect(app).toContain('document.title = `${post.title} — ${SITE_TITLE}`')
    expect(app).toContain('document.title = `Archive — ${SITE_TITLE}`')
    expect(app).toContain("brandHeading={view.kind === 'deck' ? 'h1' : 'p'}")
    expect(app).toContain('href="https://sim4ai.com/"')
    expect(app).toContain('更多技术文章：Sim4ai.com')
    expect(app).toContain('更多文章 / MORE FROM THE DECK')
  })
})

describe('server-rendered home and archive (Phase 5)', () => {
  // The real SPA shell, so the injection is tested against the exact HTML
  // the Worker serves — including the Web Analytics beacon.
  const shell = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

  function envWithShell(posts: Array<Record<string, unknown>>, shellHtml: string = shell) {
    const db = new MockD1()
    db.posts.push(...posts)
    const env: DeckEnv = {
      DB: db,
      ASSETS: { fetch: async () => new Response(shellHtml, { status: 200 }) } as DeckEnv['ASSETS'],
    }
    return { db, env }
  }

  const publicPost = (overrides: Record<string, unknown> = {}) =>
    postRow({ id: 'a', slug: 'first-post', title: 'First post', created_at: '2026-12-28T00:00:00.000Z', ...overrides })

  it('GET / returns the shell with the public post list inside #root', async () => {
    const { env } = envWithShell([
      publicPost(),
      publicPost({ id: 'b', slug: 'second-post', title: 'Second post', created_at: '2026-12-29T00:00:00.000Z' }),
      publicPost({ id: 'c', slug: 'secret', title: 'Secret', visibility: 'private', created_at: '2026-12-30T00:00:00.000Z' }),
      publicPost({ id: 'd', slug: 'deleted-one', title: 'Deleted', deleted_at: '2026-12-29T00:00:00.000Z', created_at: '2026-12-31T00:00:00.000Z' }),
    ])
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/'), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('x-robots-tag')).toBeNull()
    const html = await res.text()
    // Exactly one H1 (the site name); post titles are H2 links.
    expect(html.match(/<h1[ >]/g)?.length).toBe(1)
    expect(html).toContain('<h1>Simford 的杂货铺</h1>')
    expect(html).toContain('<h2><a href="/pub/2026/12/first-post">First post</a></h2>')
    expect(html).toContain('<h2><a href="/pub/2026/12/second-post">Second post</a></h2>')
    expect(html).toContain('这是摘要正文。')
    expect(html).not.toContain('Secret')
    expect(html).not.toContain('Deleted')
    // SPA bundle + beacon survive: the shell is reused verbatim.
    expect(html).toContain('<div id="root">')
    expect(html).toContain('/src/app/main.tsx')
    expect(html).toContain('cloudflareinsights.com/beacon.min.js')
    expect(html).toContain('"token": "55af5fd4a92c461680e6a64d3f8edb27"')
    // Canonical + footer cross-links present in raw HTML.
    expect(html).toContain('<link rel="canonical" href="https://deck.sim4ai.com/">')
    expect(html).toContain('href="https://sim4ai.com/"')
    expect(html).toContain('href="https://news.sim4ai.com/"')
    expect(html).toContain('href="https://newsnow.sim4ai.com/"')
    expect(html).toContain('<a href="/archive">Archive / 归档 →</a>')
  })

  it('GET /archive returns the list with archive title/description/canonical', async () => {
    const { env } = envWithShell([publicPost()])
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/archive'), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('x-robots-tag')).toBeNull()
    const html = await res.text()
    expect(html).toContain('<title>Archive — Simford 的杂货铺</title>')
    // NB: the shell's meta tags are self-closed (` />`), unlike renderPostPage's.
    expect(html).toContain('<meta name="description" content="归档：Simford 的杂货铺的全部公开文章，最新在前。" />')
    expect(html).toContain('<meta property="og:title" content="Archive — Simford 的杂货铺" />')
    expect(html).toContain('<meta property="og:description" content="归档：Simford 的杂货铺的全部公开文章，最新在前。" />')
    expect(html).toContain('<meta property="og:url" content="https://deck.sim4ai.com/archive" />')
    expect(html).toContain('<link rel="canonical" href="https://deck.sim4ai.com/archive">')
    expect(html.match(/<h1[ >]/g)?.length).toBe(1)
    expect(html).toContain('<h1>Archive / 归档</h1>')
    expect(html).toContain('<h2><a href="/pub/2026/12/first-post">First post</a></h2>')
    expect(html).toContain('<a href="/">← Back to Deck / 返回 Deck</a>')
    expect(html).toContain('cloudflareinsights.com/beacon.min.js')
  })

  it('authenticated owner gets the plain shell, not the SSR list', async () => {
    const { db, env } = envWithShell([publicPost()])
    const ownerEnv: DeckEnv = { ...env, DECK_OWNER_PASSWORD: 'test-secret' }
    const { key } = await mintPat(ownerEnv, 'test', ['posts:read', 'posts:write'], null)
    void db
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/', { headers: { Authorization: `Bearer ${key}` } }), ownerEnv)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('<div id="root"></div>')
    expect(html).not.toContain('First post')
  })

  it('falls back to the plain shell when the asset has no #root marker', async () => {
    const { env } = envWithShell([publicPost()], 'NO MARKER HERE')
    const res = await worker.fetch(new Request('https://deck.sim4ai.com/'), env)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('NO MARKER HERE')
  })

  it('injectSsr returns null without the root marker, and escapes list content', () => {
    expect(injectSsr('<html><body>no root</body></html>', 'home', [])).toBeNull()
    const post = {
      id: 'x', slug: 'x', title: 'A <script> "title"', source_urls: [], discussion_urls: [], summary_url: null,
      summary_markdown: '', excerpt: 'Tom & "Jerry" <b>', tags: [], cover_url: null, visibility: 'public' as const,
      version: 1, created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z',
    }
    const html = injectSsr(shell, 'home', [post])!
    expect(html).toContain('A &lt;script&gt; &quot;title&quot;')
    expect(html).toContain('Tom &amp; &quot;Jerry&quot; &lt;b&gt;')
    expect(html).not.toContain('<script>alert')
  })

  it('handleListPage returns null when the shell fetch fails', async () => {
    const db = new MockD1()
    const env: DeckEnv = {
      DB: db,
      ASSETS: { fetch: async () => new Response('missing', { status: 404 }) } as DeckEnv['ASSETS'],
    }
    expect(await handleListPage(new Request('https://deck.sim4ai.com/'), env, 'home')).toBeNull()
  })
})
