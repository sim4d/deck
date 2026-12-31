import { rowToPost } from '../../shared/validation.js'
import type { Post } from '../../shared/types.js'
import type { DeckEnv } from '../d1.js'
import { escapeHtml, renderMarkdown } from '../../shared/markdown.js'

export const NOT_FOUND_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light"><meta name="theme-color" content="#eef2f7"><link rel="icon" href="/icon.svg" type="image/svg+xml"><title>Deck — not found</title><style>html{background:#eef2f7;scrollbar-gutter:stable}body{margin:0;min-height:100vh;background:linear-gradient(135deg,#eef2f7 0%,#e9eff6 55%,#e6eef7 100%);color:#34343c;font-family:'Lato','Source Sans Pro',system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5;padding:3rem}.card{max-width:36rem;background:#ffffff;border:1px solid #dee2e6;border-radius:16px;padding:1.5rem;box-shadow:0 1px 2px rgba(52,52,60,.04),0 2px 6px rgba(52,52,60,.03)}h1{margin:0 0 .5rem;font-size:1.5rem;color:#2a2a2a}p{margin:0;color:#757575}</style></head><body><div class="card"><h1>404 — NOT FOUND</h1><p>This link is unknown, expired, or revoked.</p></div></body></html>`
export const SITE_NAME = 'Simford 的杂货铺'
export const HOME_DESCRIPTION = '有趣的文章与视频，各配一篇中文摘要。AI 新闻永不停歇，但信号藏在结构里。'
/** Default og:image for posts with no cover: the site logo. The only asset
 * in the repo is /icon.svg — an SVG, which X/Facebook ignore for previews,
 * so this improves previews only on fetchers that accept SVG. A raster
 * 1200×630 default card would need a new image file (out of scope). */
export const DEFAULT_OG_IMAGE = 'https://deck.sim4ai.com/icon.svg'
export const PUBLIC_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'x-robots-tag': 'noindex, nofollow',
  'cache-control': 'no-store',
}
/** Public /pub/ pages are indexable: no x-robots-tag. Cache stays no-store
 * (same as share pages) to avoid serving stale post content after an edit. */
export const INDEXABLE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
}

/** Plain-text meta description (~160 chars): excerpt, else stripped summary
 * markdown, else the homepage description. */
export function metaDescription(post: Pick<Post, 'excerpt' | 'summary_markdown'>): string {
  const excerpt = post.excerpt.replace(/\s+/g, ' ').trim()
  const plain = excerpt || stripMarkdown(post.summary_markdown)
  const text = plain || HOME_DESCRIPTION
  const chars = Array.from(text)
  return chars.length > 160 ? `${chars.slice(0, 159).join('')}…` : text
}

function stripMarkdown(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^[-*_]{3,}\s*$/gm, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The post page — one layout for every surface that shows a whole post:
 * the public share page (/p/:token), the public post page
 * (/pub/:yyyy/:mm/:slug), and (via the same banner + markdown structure in
 * the SPA) the owner post-detail view. A friend opening a share link must
 * get ALL of the topic in this one page, with nothing else to click
 * through to.
 *
 * Layout, top to bottom (hybrid theme: Chirpy content on the Mica light-blue
 * page wash, same tokens as the SPA — and the same wide 1152px column, the
 * same DECK header and the same inline tags, so this page looks identical
 * to the SPA post view a tile click renders):
 *   0. Site header — DECK ▮ Simford 的杂货铺, ARCHIVE + OWNER LOGIN, as on
 *      the SPA home.
 *   1. Return button — ← Back to Deck / 返回 Deck → `/` (the public home
 *      for anonymous visitors; the SPA home for the owner).
 *   2. Banner — title, date, tags, and the title-line COPY LINK button,
 *      which copies the post's own URL.
 *   3. Picture — when cover_url is set, the picture full column width,
 *      between the banner and the summary. A picture-only post has no
 *      markdown and no fallback text.
 *   4. Markdown area — the stored summary_markdown, sanitised HTML (or a
 *      plain fallback when there is neither summary nor picture).
 *   5. Links footer — SOURCE links (article/video), DISCUSSION links
 *      (e.g. Hacker News), and the SUMMARY FILE link (e.g. WorkBuddy
 *      markdown), after the markdown. Each link is labelled by type, is a
 *      real <a>, and shows its FULL URL as selectable text — so the page
 *      is shareable as-is. The footer is omitted when there are no links.
 *   6. Back-to-top button — a floating up-arrow at the bottom-right,
 *      hidden at the top of the page, shown after scrolling down 400px;
 *      clicking it smooth-scrolls to the top (same button as the SPA's
 *      Shell renders on the main page and post views).
 * The only inline script is the copy-button handler plus the back-to-top
 * show/hide and click handler (no external JS, no app JS, no tracking).
 */
export function renderPostPage(
  post: Post,
  opts: {
    backHref?: string
    canonicalUrl?: string
    indexable?: boolean
    related?: Array<{ href: string; title: string }>
  } = {},
): string {
  const backHref = opts.backHref ?? '/'
  const canonicalUrl = opts.canonicalUrl ?? ''
  const indexable = opts.indexable ?? false
  const related = opts.related ?? []
  const description = metaDescription(post)
  const robotsMeta = indexable ? '' : '<meta name="robots" content="noindex, nofollow">\n'
  const canonicalTag = canonicalUrl ? `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">\n` : ''
  const ogUrl = canonicalUrl ? `<meta property="og:url" content="${escapeHtml(canonicalUrl)}">\n` : ''
  const ogImage = `<meta property="og:image" content="${escapeHtml(post.cover_url ?? DEFAULT_OG_IMAGE)}">\n`
  const twitterCard = post.cover_url ? 'summary_large_image' : 'summary'
  const titleCopy = canonicalUrl
    ? `<button type="button" class="copy-btn" data-copy="${escapeHtml(canonicalUrl)}" title="Copy post link / 复制文章链接">COPY LINK / 复制链接</button>`
    : ''
  const linkRow = (label: string, urls: string[]) =>
    urls
      .map((u) => {
        const safe = escapeHtml(u)
        return `<div class="link-row"><span class="link-label">${label}</span><a class="link-url" href="${safe}" target="_blank" rel="noopener noreferrer">${safe}</a></div>`
      })
      .join('')
  const summaryLink = post.summary_url
    ? `<div class="link-row"><span class="link-label">SUMMARY FILE</span><a class="link-url" href="${escapeHtml(post.summary_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(post.summary_url)}</a></div>`
    : ''
  const tags = post.tags.length ? ` · ${post.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}` : ''
  const coverImage = post.cover_url
    ? `<img class="cover-image" src="${escapeHtml(post.cover_url)}" alt="${escapeHtml(post.title)}" loading="lazy">`
    : ''
  const content = post.summary_markdown
    ? `<main>${renderMarkdown(post.summary_markdown)}</main>`
    : post.cover_url
      ? ''
      : `<p style="color:var(--muted)">No summary stored in the deck — open the summary file link below.</p>`
  const hasLinks = post.source_urls.length > 0 || post.discussion_urls.length > 0 || Boolean(post.summary_url)
  const linksFooter = hasLinks
    ? `<footer class="links-footer">
<p class="links-footer-heading">SOURCES / 来源链接</p>
${linkRow('SOURCE', post.source_urls)}
${linkRow('DISCUSSION', post.discussion_urls)}
${summaryLink}
</footer>`
    : ''
  const relatedSection = related.length
    ? `<section class="related-posts">
<p class="related-heading">更多文章 / MORE FROM THE DECK</p>
<ul>
${related.map((r) => `<li><a href="${escapeHtml(r.href)}">${escapeHtml(r.title)}</a></li>`).join('\n')}
</ul>
</section>`
    : ''
  const siteFooter = `<footer class="site-footer"><a href="https://sim4ai.com/" target="_blank" rel="noopener noreferrer">更多技术文章：Sim4ai.com</a></footer>`
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#eef2f7">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
${robotsMeta}<meta name="description" content="${escapeHtml(description)}">
${canonicalTag}<meta property="og:title" content="${escapeHtml(post.title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:type" content="article">
${ogUrl}${ogImage}<meta name="twitter:card" content="${twitterCard}">
<meta name="twitter:title" content="${escapeHtml(post.title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<title>${escapeHtml(post.title)} — ${SITE_NAME}</title>
<style>
:root{color-scheme:light;--background:#eef2f7;--surface:#f6f8fa;--card:#ffffff;--border:#f3f3f3;--outline:#dee2e6;--ink:#34343c;--headings:#2a2a2a;--muted:#757575;--label:#585858;--primary:#0056b2;--link-hover:#0d6efd;--error:#B3261E;--on-surface:var(--ink);--on-surface-variant:var(--muted);--on-primary:#ffffff;--primary-container:var(--surface);--on-primary-container:var(--headings);--secondary-container:var(--surface);--outline-variant:var(--border);--surface-container:var(--surface);--surface-container-high:var(--surface)}
*{box-sizing:border-box}
html{background:var(--background);scrollbar-gutter:stable}
body{margin:0;min-height:100vh;background:linear-gradient(135deg,#eef2f7 0%,#e9eff6 55%,#e6eef7 100%);color:var(--ink);font-family:'Lato','Source Sans Pro',system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5}
.column{max-width:1152px;margin:0 auto;min-height:100vh;background:var(--card);border-left:1px solid var(--border);border-right:1px solid var(--border);padding:1.5rem 1rem}
h1,h2,h3{font-weight:700;color:var(--headings)}
a{color:var(--primary);text-decoration:none}a:hover{color:var(--link-hover);text-decoration:underline}
:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.back{display:inline-flex;align-items:center;justify-content:center;height:40px;min-height:40px;padding:0 20px;border:0;border-radius:999px;background:transparent;color:var(--primary);font-weight:600;font-size:.875rem;letter-spacing:.04em;text-decoration:none;margin-bottom:1.5rem;cursor:pointer;transition:background-image .15s ease}
.back:hover{background-image:linear-gradient(rgba(52,52,60,.05),rgba(52,52,60,.05));color:var(--primary);text-decoration:none}
.back:active{background-image:linear-gradient(rgba(52,52,60,.08),rgba(52,52,60,.08))}
.banner{border:1px solid var(--outline);border-radius:16px;background:var(--surface);color:var(--ink);box-shadow:0 1px 2px rgba(52,52,60,.04),0 2px 6px rgba(52,52,60,.03);padding:1.25rem 1.25rem 1rem;margin-bottom:2rem}
.banner h1{font-size:1.5rem;line-height:1.35;margin:.4rem 0 .6rem;color:var(--headings)}
.title-row{display:flex;flex-wrap:wrap;align-items:flex-start;gap:.75rem}
.title-row h1{flex:1;min-width:12rem}
.title-row .copy-btn{flex-shrink:0;margin-top:.4rem}
.banner .meta{font-size:.75rem;letter-spacing:.06em;font-weight:600;color:var(--label)}
.link-row{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;border-top:1px solid var(--outline);padding:.65rem 0}
.link-label{font-size:.72rem;letter-spacing:.08em;font-weight:600;color:var(--label);min-width:7.5rem}
.link-url{flex:1;min-width:12rem;word-break:break-all;font-size:.9rem;color:var(--primary)}
.link-url:hover{color:var(--link-hover);text-decoration:underline}
.links-footer{margin-top:2rem;border-top:1px solid var(--outline);padding-top:1rem}
.links-footer-heading{font-size:.72rem;letter-spacing:.08em;font-weight:600;color:var(--label);margin:0 0 .25rem}
.links-footer .link-row:first-of-type{border-top:0}
.related-posts{margin-top:2rem;border-top:1px solid var(--outline);padding-top:1rem}
.related-heading{font-size:.72rem;letter-spacing:.08em;font-weight:600;color:var(--label);margin:0 0 .5rem}
.related-posts ul{margin:0;padding-left:1.2rem}
.related-posts li{margin:.35rem 0}
.site-footer{margin-top:2rem;border-top:1px solid var(--outline);padding-top:1rem;font-size:.85rem;color:var(--muted)}
.copy-btn{display:inline-flex;align-items:center;justify-content:center;height:40px;min-height:40px;padding:0 20px;background:var(--surface);border:1px solid var(--outline);border-radius:999px;color:var(--ink);font:inherit;font-size:.75rem;font-weight:600;letter-spacing:.04em;cursor:pointer;transition:background-image .15s ease}
.copy-btn:hover{background-image:linear-gradient(rgba(52,52,60,.05),rgba(52,52,60,.05))}
.copy-btn:active{background-image:linear-gradient(rgba(52,52,60,.08),rgba(52,52,60,.08))}
.site-header{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;border-bottom:1px solid var(--outline);padding-bottom:1rem;margin-bottom:1.5rem}
.brand{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;color:var(--headings);text-decoration:none}
.brand:hover{text-decoration:none}
.brand-mark{font-size:1.5rem;font-weight:900;letter-spacing:.15em}
.brand-sub{color:var(--muted)}
.header-nav{margin-left:auto;display:flex;gap:.5rem}
.btn-ghost{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 12px;border:1px solid var(--outline);border-radius:999px;background:transparent;color:var(--ink);font-weight:600;font-size:.875rem;text-decoration:none}
.btn-ghost:hover{background-image:linear-gradient(rgba(52,52,60,.05),rgba(52,52,60,.05));text-decoration:none}
.btn-signal{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 12px;border:0;border-radius:999px;background:var(--primary);color:#fff;font-weight:600;font-size:.875rem;text-decoration:none}
.btn-signal:hover{background:var(--link-hover);color:#fff;text-decoration:none}
main h1,main h2,main h3{line-height:1.35;margin-top:1.8rem;font-weight:700}
main h1{font-size:1.45rem;border-bottom:1px solid var(--outline);padding-bottom:.35rem}
main h2{font-size:1.25rem}main h3{font-size:1.05rem}
main p{margin:.9rem 0}main ul{margin:.9rem 0;padding-left:1.4rem}
main li{margin:.35rem 0}
main code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:.1em .35em;font-size:.9em}
main pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--surface);border:1px solid var(--outline);border-radius:12px;padding:1rem;overflow:auto}
main pre code{background:none;border:0;padding:0;font-size:inherit}
main blockquote{border-left:4px solid var(--primary);background:var(--surface);border-radius:0 12px 12px 12px;margin:1rem 0;padding:.5rem 1rem;color:var(--ink)}
.cover-image{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border:1px solid var(--outline);border-radius:16px;margin:0 0 2rem}
.back-to-top{position:fixed;right:1.5rem;bottom:1.5rem;z-index:50;display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:999px;border:1px solid var(--outline);background:var(--primary);color:#fff;box-shadow:0 1px 2px rgba(52,52,60,.04),0 2px 6px rgba(52,52,60,.03);cursor:pointer;opacity:0;visibility:hidden;transform:translateY(8px);transition:opacity .2s ease,transform .2s ease,visibility .2s;pointer-events:none}
.back-to-top--visible{opacity:1;visibility:visible;transform:translateY(0);pointer-events:auto}
.back-to-top:hover{background:var(--link-hover)}
@media (prefers-reduced-motion: reduce){.back-to-top{transition:none}}
</style>
</head><body>
<div class="column">
<header class="site-header"><a class="brand" href="/"><span class="brand-mark">DECK ▮</span><span class="brand-sub">Simford 的杂货铺</span></a><span class="header-nav"><a class="btn-ghost" href="/archive">ARCHIVE</a><a class="btn-signal" href="/">OWNER LOGIN</a></span></header>
<a class="back" href="${escapeHtml(backHref)}">← Back to Deck / 返回 Deck</a>
<header class="banner">
<p class="meta">DECK ▮ ${escapeHtml(new Date(post.created_at).toISOString().slice(0, 10))}${tags}</p>
<div class="title-row"><h1>${escapeHtml(post.title)}</h1>${titleCopy}</div>
</header>
${coverImage}
${content}
${linksFooter}
${relatedSection}
${siteFooter}
<button type="button" class="back-to-top" aria-label="Back to top / 回到顶部" title="Back to top / 回到顶部"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg></button>
</div>
<script>
document.querySelectorAll('.copy-btn').forEach(function (btn) {
  var orig = btn.textContent
  btn.addEventListener('click', function () {
    var url = btn.getAttribute('data-copy') || ''
    var done = function () { btn.textContent = 'COPIED ✓'; setTimeout(function () { btn.textContent = orig; }, 1500) }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, done)
    else { var t = document.createElement('textarea'); t.value = url; document.body.appendChild(t); t.select(); try { document.execCommand('copy') } catch (e) {} document.body.removeChild(t); done() }
  })
})
var backToTop = document.querySelector('.back-to-top')
if (backToTop) {
  var onScroll = function () {
    if (window.scrollY > 400) backToTop.classList.add('back-to-top--visible')
    else backToTop.classList.remove('back-to-top--visible')
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()
  backToTop.addEventListener('click', function () {
    var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
  })
}
</script>
<!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "55af5fd4a92c461680e6a64d3f8edb27"}'></script><!-- End Cloudflare Web Analytics -->
</body></html>`
}

/** GET /p/:token — an unauthenticated route, checked before any auth gate.
 * Fail closed, with the same minimal 404 for unknown / expired / revoked
 * tokens, so no one can probe token validity. Returns only that one post. */
export async function handlePublicShare(request: Request, env: DeckEnv, token: string): Promise<Response> {
  const share = await env.DB.prepare(
    'SELECT s.*, p.* FROM shares s JOIN posts p ON p.id = s.post_id WHERE s.token = ? AND s.revoked_at IS NULL AND p.deleted_at IS NULL',
  )
    .bind(token)
    .first<Record<string, unknown>>()
  if (!share) return new Response(NOT_FOUND_HTML, { status: 404, headers: PUBLIC_HEADERS })
  if (share.expires_at && new Date(share.expires_at as string) <= new Date())
    return new Response(NOT_FOUND_HTML, { status: 404, headers: PUBLIC_HEADERS })
  const post = rowToPost(share)
  const origin = new URL(request.url).origin
  return new Response(renderPostPage(post, { canonicalUrl: `${origin}/p/${token}` }), { status: 200, headers: PUBLIC_HEADERS })
}

/** GET /pub/:yyyy/:mm/:slug — the public post page for posts whose visibility
 * is 'public'. The slug is the lookup key; a yyyy/mm mismatch 301-redirects
 * to the post's canonical dated URL. Unknown/private slugs 404 identically. */
export async function handlePublicPost(
  request: Request,
  env: DeckEnv,
  year: string,
  month: string,
  slug: string,
): Promise<Response> {
  const row = await env.DB.prepare(
    "SELECT * FROM posts WHERE slug = ? AND visibility = 'public' AND deleted_at IS NULL",
  )
    .bind(slug)
    .first<Record<string, unknown>>()
  if (!row) return new Response(NOT_FOUND_HTML, { status: 404, headers: PUBLIC_HEADERS })
  const post = rowToPost(row)
  const created = new Date(post.created_at)
  const canonicalYear = String(created.getUTCFullYear()).padStart(4, '0')
  const canonicalMonth = String(created.getUTCMonth() + 1).padStart(2, '0')
  if (year !== canonicalYear || month !== canonicalMonth) {
    return new Response(null, {
      status: 301,
      headers: {
        ...INDEXABLE_HEADERS,
        location: `/pub/${canonicalYear}/${canonicalMonth}/${encodeURIComponent(post.slug)}`,
      },
    })
  }
  // Most recent 3 other public posts for internal linking. Same-tag
  // preference (a JSON/LIKE query on tags) is a follow-up; kept simple and
  // correct with slug exclusion here.
  let related: Array<{ href: string; title: string }> = []
  try {
    const others = await env.DB.prepare(
      "SELECT * FROM posts WHERE visibility = 'public' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50",
    ).all<Record<string, unknown>>()
    related = others.results
      .map((r) => rowToPost(r))
      .filter((p) => p.slug !== post.slug)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 3)
      .map((p) => {
        const date = new Date(p.created_at)
        const y = String(date.getUTCFullYear()).padStart(4, '0')
        const m = String(date.getUTCMonth() + 1).padStart(2, '0')
        return { href: `/pub/${y}/${m}/${encodeURIComponent(p.slug)}`, title: p.title }
      })
  } catch {
    related = []
  }
  return new Response(
    renderPostPage(post, {
      canonicalUrl: `${new URL(request.url).origin}/pub/${canonicalYear}/${canonicalMonth}/${encodeURIComponent(post.slug)}`,
      indexable: true,
      related,
    }),
    { status: 200, headers: INDEXABLE_HEADERS },
  )
}
