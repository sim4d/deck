import { rowToPost } from '../../shared/validation.js'
import { escapeHtml } from '../../shared/markdown.js'
import type { DeckEnv } from '../d1.js'

export const SITE_ORIGIN = 'https://deck.sim4ai.com'

export const ROBOTS_TXT = `User-agent: *
Allow: /
Allow: /pub/
Disallow: /api/
Disallow: /p/
Disallow: /new
Disallow: /settings
Sitemap: ${SITE_ORIGIN}/sitemap.xml
`

function utcDateParts(iso: string): { year: string; month: string; day: string } {
  const date = new Date(iso)
  if (!Number.isNaN(date.getTime())) {
    return {
      year: String(date.getUTCFullYear()).padStart(4, '0'),
      month: String(date.getUTCMonth() + 1).padStart(2, '0'),
      day: date.toISOString().slice(0, 10),
    }
  }
  return { year: iso.slice(0, 4) || '1970', month: iso.slice(5, 7) || '01', day: iso.slice(0, 10) }
}

export async function handleSitemap(env: DeckEnv): Promise<Response> {
  const rows = await env.DB.prepare(
    "SELECT * FROM posts WHERE visibility = 'public' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 500",
  ).all<Record<string, unknown>>()
  const posts = rows.results
    .map((r) => rowToPost(r))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 500)
  const urls = [
    `<url><loc>${SITE_ORIGIN}/</loc></url>`,
    `<url><loc>${SITE_ORIGIN}/archive</loc></url>`,
    ...posts.map((post) => {
      const created = utcDateParts(post.created_at)
      const lastmod = utcDateParts(post.updated_at || post.created_at).day
      const loc = `${SITE_ORIGIN}/pub/${created.year}/${created.month}/${encodeURIComponent(post.slug)}`
      return `<url><loc>${escapeHtml(loc)}</loc><lastmod>${escapeHtml(lastmod)}</lastmod></url>`
    }),
  ]
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
  return new Response(xml, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  })
}

export function handleRobots(): Response {
  return new Response(ROBOTS_TXT, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
}
