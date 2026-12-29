import { describe, expect, it } from 'vitest'
import type { DeckEnv } from '../src/worker/d1.js'
import { handlePublicApi } from '../src/worker/routes/public.js'
import { handlePublicPost, handlePublicShare } from '../src/worker/routes/share.js'
import { MockD1 } from './mock-d1.js'

function setup() {
  const db = new MockD1()
  const env: DeckEnv = { DB: db, ASSETS: {} as DeckEnv['ASSETS'] }
  const base = {
    source_urls: JSON.stringify(['https://example.com/article']),
    discussion_urls: JSON.stringify(['https://news.ycombinator.com/item?id=51072633']),
    summary_url: 'https://a4e153fa6b53e0d56.app.workbuddy.host/?sharecode=3CE2B3BCW5',
    summary_markdown: '# 中文摘要\n\n这是**摘要**正文。',
    excerpt: '这是摘要正文。', tags: JSON.stringify(['ai']), cover_url: null,
    version: 1, created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
  }
  db.posts.push({ id: 'pub-1', slug: 'public-post', title: 'Public post', visibility: 'public', ...base })
  db.posts.push({ id: 'priv-1', slug: 'private-post', title: 'Private post', visibility: 'private', ...base, summary_markdown: 'PRIVATE SECRET' })
  db.shares.push({ id: 's1', token: 'goodtoken123', post_id: 'priv-1', created_at: '2026-12-28T00:00:00.000Z', expires_at: null, revoked_at: null })
  return { db, env }
}

describe('public API (/api/public/*)', () => {
  it('lists only public posts, without the full summary text', async () => {
    const { env } = setup()
    const res = await handlePublicApi(new Request('https://deck.sim4ai.com/api/public/posts'), env, '/api/public/posts')
    const body = (await res.json()) as { posts: Record<string, unknown>[] }
    expect(body.posts).toHaveLength(1)
    expect(body.posts[0]!.slug).toBe('public-post')
    expect(body.posts[0]!).not.toHaveProperty('summary_markdown')
  })
  it('returns the full public post by slug, and 404 for a private slug', async () => {
    const { env } = setup()
    const ok = await handlePublicApi(new Request('https://deck.sim4ai.com/api/public/posts/public-post'), env, '/api/public/posts/public-post')
    expect(ok.status).toBe(200)
    const body = (await ok.json()) as { post: Record<string, unknown> }
    expect(body.post.summary_markdown).toContain('中文摘要')
    const priv = await handlePublicApi(new Request('https://deck.sim4ai.com/api/public/posts/private-post'), env, '/api/public/posts/private-post')
    expect(priv.status).toBe(404)
  })
})

describe('public post pages (banner + markdown + return)', () => {
  it('/pub/:yyyy/:mm/:slug renders the banner with all links (full URLs) and the rendered summary', async () => {
    const { env } = setup()
    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/public-post'), env, '2026', '12', 'public-post')
    expect(res.status).toBe(200)
    const html = await res.text()
    // Banner: labelled links, full URLs visible, copyable.
    expect(html).toContain('SOURCE')
    expect(html).toContain('https://example.com/article')
    expect(html).toContain('DISCUSSION')
    expect(html).toContain('https://news.ycombinator.com/item?id=51072633')
    expect(html).toContain('SUMMARY FILE')
    expect(html).toContain('https://a4e153fa6b53e0d56.app.workbuddy.host/?sharecode=3CE2B3BCW5')
    // Return button to the deck home.
    expect(html).toContain('← Back to Deck / 返回 Deck')
    expect(html).toContain('href="/"')
    // Markdown area below the banner, rendered (not raw markdown).
    expect(html).toContain('<h1>中文摘要</h1>')
    expect(html).toContain('<strong>摘要</strong>')
    expect(html).not.toContain('PRIVATE SECRET')
    // Same wide column, site header and inline tags as the SPA post view
    // (a tile click must look identical to a browser refresh).
    expect(html).toContain('max-width:1152px')
    // Stable scrollbar gutter: a short page (no scrollbar) must lay out at
    // the same width as a long post page (scrollbar), so the centred column
    // does not shift when navigating between them.
    expect(html).toContain('scrollbar-gutter:stable')
    expect(html).toContain('Simford 的杂货铺')
    expect(html).toContain('OWNER LOGIN')
    expect(html).toContain('DECK ▮ 2026-12-28 · #ai')
    expect(html).not.toContain('class="tags"')
    expect(html).not.toContain('Public post. / 公开文章。')
  })
  it('/pub/:yyyy/:mm/:slug 404s for a private post, same as for a missing one', async () => {
    const { env } = setup()
    const priv = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/private-post'), env, '2026', '12', 'private-post')
    const missing = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/nope'), env, '2026', '12', 'nope')
    expect(priv.status).toBe(404)
    expect(await priv.text()).toBe(await missing.text())
  })
  it('renders a picture after the banner and before the summary, and a picture-only post has no empty-summary fallback', async () => {
    const { db, env } = setup()
    db.posts.push({
      id: 'pic-1', slug: 'picture-post', title: 'Sunrise <798>', source_urls: JSON.stringify([]),
      discussion_urls: JSON.stringify([]), summary_url: null, summary_markdown: '# 图片摘要',
      excerpt: '图片摘要', tags: JSON.stringify(['photo']),
      cover_url: 'https://deck.sim4ai.com/img/img/a.webp?x=1&y=2', visibility: 'public', version: 1,
      created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
    })
    db.posts.push({
      id: 'pic-2', slug: 'picture-only', title: 'Picture only', source_urls: JSON.stringify([]),
      discussion_urls: JSON.stringify([]), summary_url: null, summary_markdown: '',
      excerpt: '', tags: JSON.stringify([]),
      cover_url: 'https://deck.sim4ai.com/img/img/b.webp', visibility: 'public', version: 1,
      created_at: '2026-12-28T00:00:00.000Z', updated_at: '2026-12-28T00:00:00.000Z', deleted_at: null,
    })
    db.shares.push({ id: 's-pic', token: 'pictoken', post_id: 'pic-2', created_at: '2026-12-28T00:00:00.000Z', expires_at: null, revoked_at: null })

    const pub = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/picture-post'), env, '2026', '12', 'picture-post')
    const html = await pub.text()
    const img = '<img class="cover-image" src="https://deck.sim4ai.com/img/img/a.webp?x=1&amp;y=2" alt="Sunrise &lt;798&gt;"'
    expect(html).toContain(img)
    expect(html.indexOf(img)).toBeGreaterThan(html.indexOf('</header>'))
    expect(html.indexOf(img)).toBeLessThan(html.indexOf('<main>'))

    const only = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/picture-only'), env, '2026', '12', 'picture-only')
    const onlyHtml = await only.text()
    expect(onlyHtml).toContain('<img class="cover-image" src="https://deck.sim4ai.com/img/img/b.webp" alt="Picture only"')
    expect(onlyHtml).not.toContain('No summary stored in the deck')

    const share = await handlePublicShare(new Request('https://deck.sim4ai.com/p/pictoken'), env, 'pictoken')
    const shareHtml = await share.text()
    expect(shareHtml).toContain('<img class="cover-image" src="https://deck.sim4ai.com/img/img/b.webp" alt="Picture only"')
    expect(shareHtml).not.toContain('No summary stored in the deck')
  })
  it('renders the links footer after the markdown content, not in the banner', async () => {
    const { env } = setup()
    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/public-post'), env, '2026', '12', 'public-post')
    expect(res.status).toBe(200)
    const html = await res.text()
    const markdownIndex = html.indexOf('<h1>中文摘要</h1>')
    const sourceIndex = html.indexOf('SOURCE')
    const footerHeadingIndex = html.indexOf('SOURCES / 来源链接')
    const footerIndex = html.indexOf('<footer class="links-footer">')
    expect(markdownIndex).toBeGreaterThan(-1)
    expect(footerIndex).toBeGreaterThan(markdownIndex)
    expect(sourceIndex).toBeGreaterThan(markdownIndex)
    expect(footerHeadingIndex).toBeGreaterThan(markdownIndex)
    const beforeMarkdown = html.slice(0, markdownIndex)
    const banner = beforeMarkdown.slice(beforeMarkdown.indexOf('<header class="banner">'))
    expect(banner).not.toContain('SOURCE')
    expect(banner).not.toContain('DISCUSSION')
    expect(banner).not.toContain('SUMMARY FILE')
  })
  it('renders a floating back-to-top button with the scroll show/hide logic', async () => {
    const { env } = setup()
    const res = await handlePublicPost(new Request('https://deck.sim4ai.com/pub/2026/12/public-post'), env, '2026', '12', 'public-post')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('class="back-to-top"')
    expect(html).toContain('aria-label="Back to top / 回到顶部"')
    expect(html).toContain('back-to-top--visible')
    expect(html).toContain('window.scrollY > 400')
    expect(html).toContain("window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })")
  })

  it('/p/:token uses the same page layout (banner, links, return, rendered summary)', async () => {
    const { env } = setup()
    const res = await handlePublicShare(new Request('https://deck.sim4ai.com/p/goodtoken123'), env, 'goodtoken123')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('SOURCE')
    expect(html).toContain('https://example.com/article')
    expect(html).toContain('← Back to Deck / 返回 Deck')
    // The shared post is the private one, reached only via its token:
    // its own summary IS shown, but the other (public) post never leaks.
    expect(html).toContain('PRIVATE SECRET')
    expect(html).not.toContain('Public post')
  })
})
