import { rowToPost } from '../../shared/validation.js'
import { err, json, type DeckEnv } from '../d1.js'

/**
 * Public read API — the ONLY unauthenticated JSON surface, and the one the
 * anonymous deck home uses. It can only ever return posts whose visibility
 * is 'public': the query itself filters on visibility, so a private post
 * cannot leak through a bug in the caller. The list returns excerpts and
 * links only (no summary_markdown); the single-post endpoint returns the
 * full post, which is exactly what /pub/:slug renders as HTML.
 * There is intentionally no endpoint that lists shares or private posts.
 */
function publicSummary(post: ReturnType<typeof rowToPost>) {
  return {
    id: post.id, slug: post.slug, title: post.title, excerpt: post.excerpt,
    tags: post.tags, source_urls: post.source_urls, discussion_urls: post.discussion_urls,
    summary_url: post.summary_url, cover_url: post.cover_url, created_at: post.created_at,
  }
}

export async function handlePublicApi(request: Request, env: DeckEnv, pathname: string): Promise<Response> {
  const parts = pathname.split('/').filter(Boolean) // api/public/posts[/slug]
  const slug = parts[3]
  if (request.method === 'GET' && !slug) {
    const rows = await env.DB.prepare(
      "SELECT * FROM posts WHERE visibility = 'public' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50",
    ).all<Record<string, unknown>>()
    return json({ posts: rows.results.map((r) => publicSummary(rowToPost(r))) })
  }
  if (request.method === 'GET' && slug) {
    const row = await env.DB.prepare(
      "SELECT * FROM posts WHERE slug = ? AND visibility = 'public' AND deleted_at IS NULL",
    )
      .bind(decodeURIComponent(slug))
      .first<Record<string, unknown>>()
    if (!row) return err(404, 'post not found')
    return json({ post: rowToPost(row) })
  }
  return err(405, 'method not allowed')
}
