import { rowToPost } from '../../shared/validation.js'
import type { Post } from '../../shared/types.js'
import type { DeckEnv } from '../d1.js'
import { escapeHtml } from '../../shared/markdown.js'
import { INDEXABLE_HEADERS, SITE_NAME } from './share.js'
import { SITE_ORIGIN } from './seo.js'

export const ARCHIVE_TITLE = `Archive — ${SITE_NAME}`
export const ARCHIVE_DESCRIPTION = '归档：Simford 的杂货铺的全部公开文章，最新在前。'
/** Same tagline the SPA home shows under the brand. */
export const TAGLINE = '有趣的文章与视频，随心不定期更新。'

const ROOT_MARKER = '<div id="root"></div>'

function publicPostHref(post: Post): string {
  const date = new Date(post.created_at)
  const y = String(date.getUTCFullYear()).padStart(4, '0')
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `/pub/${y}/${m}/${encodeURIComponent(post.slug)}`
}

/**
 * The server-rendered post list that replaces the empty #root for crawlers
 * and no-JS visitors. The SPA boots with createRoot (not hydrateRoot), so
 * it replaces this whole block on mount — the app behaves exactly as
 * before, and this markup is first-paint/SEO content only. It must never
 * contain anything the SPA does not also show to anonymous visitors:
 * public posts only, same titles/excerpts/links as the SPA tiles.
 */
export function renderListInner(posts: Post[], kind: 'home' | 'archive'): string {
  const heading = kind === 'home' ? SITE_NAME : 'Archive / 归档'
  const intro = kind === 'home' ? TAGLINE : '全部公开文章，最新在前。'
  const nav =
    kind === 'home'
      ? '<p><a href="/archive">Archive / 归档 →</a></p>'
      : '<p><a href="/">← Back to Deck / 返回 Deck</a></p>'
  const items = posts
    .map((post) => {
      const date = post.created_at.slice(0, 10)
      const tags = post.tags.length ? ` ${post.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}` : ''
      const cover = post.cover_url
        ? `<img src="${escapeHtml(post.cover_url)}" alt="${escapeHtml(post.title)}" loading="lazy">`
        : ''
      const excerpt = post.excerpt ? `<p>${escapeHtml(post.excerpt)}</p>` : ''
      return `<article>${cover}<p>${escapeHtml(date)}${tags}</p><h2><a href="${escapeHtml(publicPostHref(post))}">${escapeHtml(post.title)}</a></h2>${excerpt}</article>`
    })
    .join('\n')
  const list = items || '<p>No posts yet.</p>'
  // Same three portal links as the SPA footer (src/app/App.tsx), so the
  // cross-link graph is visible in raw HTML too, not only after JS runs.
  const footer = `<footer class="site-footer"><a href="https://sim4ai.com/" target="_blank" rel="noopener noreferrer">更多技术文章：Sim4ai.com</a> · <a href="https://news.sim4ai.com/" target="_blank" rel="noopener noreferrer">每日精选 Digest：News.sim4ai.com</a> · <a href="https://newsnow.sim4ai.com/" target="_blank" rel="noopener noreferrer">实时热榜：NewsNow.sim4ai.com</a></footer>`
  return `<h1>${escapeHtml(heading)}</h1>\n<p>${escapeHtml(intro)}</p>\n${nav}\n${list}\n${footer}`
}

function replaceMeta(html: string, attr: string, value: string): string {
  // Matches <meta name="..." content="..." /> (or ..."/>); the content
  // never contains a double quote, so [^"]* is safe.
  return html.replace(
    new RegExp(`(<meta ${attr} content=")[^"]*(" ?\\/>)`),
    `$1${escapeHtml(value)}$2`,
  )
}

/**
 * Inject the SSR list into the built SPA shell (index.html as served by
 * ASSETS). The shell keeps its script tags, stylesheet, meta and beacon
 * untouched — only #root gains content, plus a canonical link, and (for
 * /archive) archive-specific title/description/OG tags. Returns null when
 * the shell lacks the expected #root marker, so the caller can fall back
 * to serving the untouched shell.
 */
export function injectSsr(shell: string, kind: 'home' | 'archive', posts: Post[]): string | null {
  if (!shell.includes(ROOT_MARKER)) return null
  const inner = renderListInner(posts, kind)
  let html = shell.replace(ROOT_MARKER, `<div id="root">${inner}</div>`)
  const canonical = kind === 'home' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}/archive`
  html = html.replace('</head>', `<link rel="canonical" href="${canonical}">\n</head>`)
  if (kind === 'archive') {
    html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(ARCHIVE_TITLE)}</title>`)
    html = replaceMeta(html, 'name="description"', ARCHIVE_DESCRIPTION)
    html = replaceMeta(html, 'property="og:title"', ARCHIVE_TITLE)
    html = replaceMeta(html, 'property="og:description"', ARCHIVE_DESCRIPTION)
    html = replaceMeta(html, 'property="og:url"', `${SITE_ORIGIN}/archive`)
  }
  return html
}

async function loadPublicPosts(env: DeckEnv): Promise<Post[]> {
  const rows = await env.DB.prepare(
    "SELECT * FROM posts WHERE visibility = 'public' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 500",
  ).all<Record<string, unknown>>()
  return rows.results
    .map((r) => rowToPost(r))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 500)
}

/**
 * GET / or /archive for an anonymous visitor: the SPA shell with the
 * public post list server-rendered inside #root, served indexable (no
 * x-robots-tag). Returns null when the SSR render cannot be produced
 * (DB error, shell fetch failure, unexpected shell shape), so the caller
 * serves the plain shell — the homepage must never 500.
 */
export async function handleListPage(
  request: Request,
  env: DeckEnv,
  kind: 'home' | 'archive',
): Promise<Response | null> {
  try {
    const posts = await loadPublicPosts(env)
    const shellRes = await env.ASSETS.fetch(new Request(new URL('/', request.url), request))
    if (shellRes.status !== 200) return null
    const html = injectSsr(await shellRes.text(), kind, posts)
    if (html === null) return null
    return new Response(html, { status: 200, headers: INDEXABLE_HEADERS })
  } catch {
    return null
  }
}
