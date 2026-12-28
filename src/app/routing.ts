export type Route =
  | { kind: 'deck' }
  | { kind: 'archive' }
  | { kind: 'public-detail'; year: string; month: string; slug: string }
  | { kind: 'post-detail'; year: string; month: string; slug: string }
  | { kind: 'new' }
  | { kind: 'settings' }
  | { kind: 'edit'; slug: string }

/** Split an ISO created_at into the UTC year/month used by dated post URLs. */
export function postDateParts(createdAt: string): { year: string; month: string } {
  const date = new Date(createdAt)
  if (!Number.isNaN(date.getTime())) {
    return {
      year: String(date.getUTCFullYear()).padStart(4, '0'),
      month: String(date.getUTCMonth() + 1).padStart(2, '0'),
    }
  }
  // Malformed timestamp fallback: keep the path shape valid.
  return { year: createdAt.slice(0, 4) || '1970', month: createdAt.slice(5, 7) || '01' }
}

/**
 * Map a browser pathname to a Deck view:
 *   /                         -> deck/list
 *   /archive                  -> archive
 *   /pub/<yyyy>/<mm>/<slug>   -> public detail
 *   /posts/<yyyy>/<mm>/<slug> -> owner detail (private post)
 *   /new                      -> new post form
 *   /settings                 -> settings
 *   /pub/<yyyy>/<mm>/<slug>/edit   -> edit form (public post)
 *   /posts/<yyyy>/<mm>/<slug>/edit -> edit form (private post)
 * Anything else (including legacy undated /pub/<slug> and /posts/<slug>)
 * falls back to the deck/list view.
 */
export function parsePath(pathname: string): Route {
  const segments = pathname.split('/').filter(Boolean)
  if (segments.length === 1 && segments[0] === 'archive') return { kind: 'archive' }
  if (segments.length === 1 && segments[0] === 'new') return { kind: 'new' }
  if (segments.length === 1 && segments[0] === 'settings') return { kind: 'settings' }
  if (segments.length === 5 && segments[4] === 'edit') {
    const [prefix, year = '', month = '', raw = ''] = segments
    if ((prefix === 'pub' || prefix === 'posts') && isYearMonth(year, month)) {
      const slug = decodeSlug(raw)
      if (slug) return { kind: 'edit', slug }
    }
    return { kind: 'deck' }
  }
  if (segments.length !== 4) return { kind: 'deck' }
  const [prefix, year = '', month = '', raw = ''] = segments
  if (!isYearMonth(year, month)) return { kind: 'deck' }
  const slug = decodeSlug(raw)
  if (!slug) return { kind: 'deck' }
  if (prefix === 'pub') return { kind: 'public-detail', year, month, slug }
  if (prefix === 'posts') return { kind: 'post-detail', year, month, slug }
  return { kind: 'deck' }
}

function isYearMonth(year: string, month: string): boolean {
  if (!/^\d{4}$/.test(year)) return false
  if (!/^\d{2}$/.test(month) || Number(month) < 1 || Number(month) > 12) return false
  return true
}

function decodeSlug(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    // Malformed percent-encoding: fall back to the raw segment.
    return raw
  }
}

export function publicPostPath(slug: string, createdAt: string): string {
  const { year, month } = postDateParts(createdAt)
  return `/pub/${year}/${month}/${encodeURIComponent(slug)}`
}

export function privatePostPath(slug: string, createdAt: string): string {
  const { year, month } = postDateParts(createdAt)
  return `/posts/${year}/${month}/${encodeURIComponent(slug)}`
}

/** Edit-form URL for a post: its detail URL plus /edit. */
export function editPostPath(slug: string, createdAt: string, visibility: string): string {
  const detail = visibility === 'public' ? publicPostPath(slug, createdAt) : privatePostPath(slug, createdAt)
  return `${detail}/edit`
}
