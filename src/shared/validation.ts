import type { Post, PostInput } from './types.js'

export const MAX_TITLE = 300
export const MAX_SUMMARY = 200_000 // ~3000 Chinese words is far below this; the cap is abuse protection

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function cleanUrls(value: unknown): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value)) return null
  const out: string[] = []
  for (const v of value) {
    if (!isHttpUrl(v)) return null
    if (!out.includes(v)) out.push(v)
  }
  return out
}

function cleanTags(value: unknown): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value)) return null
  const out: string[] = []
  for (const v of value) {
    if (typeof v !== 'string') return null
    const t = v.trim().slice(0, 40)
    if (t && !out.includes(t)) out.push(t)
  }
  return out.slice(0, 20)
}

/** Plain text, no markdown marks — for titles, labels and the excerpt. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/^ {0,3}(?:#{1,6}|>|[-*+]|\d{1,9}[.)])\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)(?=\S)([^\n]{0,500}?\S)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim()
}

export function makeExcerpt(summaryMarkdown: string): string {
  const plain = stripMarkdown(summaryMarkdown)
  return plain.length > 200 ? plain.slice(0, 197) + '…' : plain
}

export function slugify(title: string, fallback: string): string {
  // Chinese titles have no ASCII slug: keep a short pinyin-free slug from
  // latin chars when present, otherwise fall back to a random id suffix.
  // Strip non-ASCII BEFORE collapsing/trimming dashes: a dash that separated
  // two CJK words would otherwise become a leading/trailing dash once the
  // CJK is removed — e.g. "…反击，马斯克…，Anthropic…" used to yield
  // "--anthropic" instead of "anthropic".
  const cleaned = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/[^\x00-\x7F]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  // Truncate at a word boundary: a hard 60-char cut can split a word
  // mid-syllable (e.g. a translated title used to yield
  // "...-showed-his-secret-we"). If the cut lands inside a word, backtrack
  // to the previous dash; a single 60+ char word keeps the hard cut, since
  // there is no boundary to use. Existing slugs are never rewritten — this
  // only affects slugs generated for new posts.
  let ascii = cleaned.slice(0, 60)
  if (cleaned.length > 60 && cleaned[60] !== '-') {
    const cut = ascii.lastIndexOf('-')
    if (cut > 0) ascii = ascii.slice(0, cut)
  }
  ascii = ascii.replace(/-+$/g, '')
  return ascii || fallback
}

/** Slugs are lowercase ascii words joined by single dashes, no leading or trailing dash. */
export function isValidSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && slug.length >= 1 && slug.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
}

export interface ValidatedPostInput {
  title: string
  source_urls: string[]
  discussion_urls: string[]
  summary_url: string | null
  summary_markdown: string
  tags: string[]
  cover_url: string | null
  visibility: 'private' | 'public'
}

/** Returns an error string, or the cleaned input. Shared by Worker and tests. */
export function validatePostInput(input: unknown): { ok: true; value: ValidatedPostInput } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'body must be a JSON object' }
  const o = input as Record<string, unknown>
  if (typeof o.title !== 'string' || !o.title.trim() || o.title.trim().length > MAX_TITLE)
    return { ok: false, error: 'title is required (max 300 chars)' }
  const source_urls = cleanUrls(o.source_urls)
  if (source_urls === null) return { ok: false, error: 'source_urls must be a list of http(s) URLs' }
  const discussion_urls = cleanUrls(o.discussion_urls)
  if (discussion_urls === null) return { ok: false, error: 'discussion_urls must be a list of http(s) URLs' }
  if (o.summary_url !== undefined && o.summary_url !== null && !isHttpUrl(o.summary_url))
    return { ok: false, error: 'summary_url must be an http(s) URL or null' }
  if (o.summary_markdown !== undefined && typeof o.summary_markdown !== 'string')
    return { ok: false, error: 'summary_markdown must be a string' }
  const summary_markdown = typeof o.summary_markdown === 'string' ? o.summary_markdown : ''
  if (summary_markdown.length > MAX_SUMMARY) return { ok: false, error: 'summary_markdown is too long' }
  const tags = cleanTags(o.tags)
  if (tags === null) return { ok: false, error: 'tags must be a list of strings' }
  if (o.cover_url !== undefined && o.cover_url !== null && !isHttpUrl(o.cover_url))
    return { ok: false, error: 'cover_url must be an http(s) URL or null' }
  const cover_url = (o.cover_url as string | null) ?? null
  if (source_urls.length === 0 && !cover_url)
    return { ok: false, error: 'a post needs at least one source URL or a picture' }
  if (o.visibility !== undefined && o.visibility !== 'private' && o.visibility !== 'public')
    return { ok: false, error: "visibility must be 'private' or 'public'" }
  return {
    ok: true,
    value: {
      title: o.title.trim(),
      source_urls,
      discussion_urls,
      summary_url: (o.summary_url as string | null) ?? null,
      summary_markdown,
      tags,
      cover_url,
      // New posts are private by default: Public must be explicitly selected
      // (form checkbox, or visibility:'public' via REST/MCP). Visitors only
      // ever see posts whose visibility is 'public'.
      visibility: (o.visibility as 'private' | 'public') ?? 'private',
    },
  }
}

export function rowToPost(row: Record<string, unknown>): Post {
  return {
    id: row.id as string,
    slug: row.slug as string,
    title: row.title as string,
    source_urls: JSON.parse(row.source_urls as string) as string[],
    discussion_urls: JSON.parse(row.discussion_urls as string) as string[],
    summary_url: (row.summary_url as string | null) ?? null,
    summary_markdown: (row.summary_markdown as string) ?? '',
    excerpt: (row.excerpt as string) ?? '',
    tags: JSON.parse(row.tags as string) as string[],
    cover_url: (row.cover_url as string | null) ?? null,
    visibility: (row.visibility as 'private' | 'public') ?? 'private',
    version: row.version as number,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  }
}
