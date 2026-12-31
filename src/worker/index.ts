import { authenticate } from './auth/index.js'
import { err, type DeckEnv } from './d1.js'
import { handleAdmin } from './routes/admin.js'
import { handleAuth } from './routes/auth.js'
import { handleMcp } from './routes/mcp.js'
import { handlePosts } from './routes/posts.js'
import { handleListPage } from './routes/home.js'
import { handlePublicApi } from './routes/public.js'
import { handlePublicPost, handlePublicShare, NOT_FOUND_HTML, PUBLIC_HEADERS } from './routes/share.js'
import { handleRobots, handleSitemap } from './routes/seo.js'
import { handleImage, handleUploads } from './routes/uploads.js'
import { ensureSchema } from './schema.js'

export default {
  async fetch(request: Request, env: DeckEnv): Promise<Response> {
    await ensureSchema(env)
    const url = new URL(request.url)
    const pathname = url.pathname

    // 1. Public surfaces — checked BEFORE any auth gate.
    //    /p/:token (share link, one post) and /pub/:yyyy/:mm/:slug (public
    //    post, one post) never reveal anything else; /api/public/* only
    //    returns visibility='public' posts. The anonymous deck home uses
    //    these. Legacy undated /pub/:slug is NOT served (404).
    if (request.method === 'GET' && pathname.startsWith('/p/')) {
      const token = decodeURIComponent(pathname.slice(3).split('/')[0] ?? '')
      if (!token) return err(404, 'not found')
      return handlePublicShare(request, env, token)
    }
    if (request.method === 'GET' && pathname.startsWith('/img/')) {
      return handleImage(request, env, pathname)
    }
    if (request.method === 'GET' && pathname.startsWith('/pub/')) {
      const parts = pathname.slice(5).split('/')
      // /pub/<yyyy>/<mm>/<slug>/edit is the owner edit form (an SPA route),
      // not a public post — let it fall through to the SPA shell below
      // instead of 404ing here. Anonymous visitors opening it get the
      // public deck list from the SPA, never the form.
      if (parts.length === 4 && parts[3] === 'edit' && parts.slice(0, 3).every(Boolean)) {
        // fall through to the SPA fallback at the end of fetch()
      } else if (parts.length !== 3 || parts.some((p) => !p)) {
        return new Response(NOT_FOUND_HTML, { status: 404, headers: PUBLIC_HEADERS })
      } else {
        let year: string, month: string, slug: string
        try {
          year = decodeURIComponent(parts[0]!)
          month = decodeURIComponent(parts[1]!)
          slug = decodeURIComponent(parts[2]!)
        } catch {
          return new Response(NOT_FOUND_HTML, { status: 404, headers: PUBLIC_HEADERS })
        }
        // An authenticated owner gets the SPA shell instead of the static
        // public share page, so a refresh shows the same owner view (EDIT
        // + admin nav) as clicking a tile in the SPA. The SPA boots, verifies
        // the session via /api/auth/me, and renders the auth-aware PostPage.
        // Anonymous visitors still get the static share page below.
        if (await authenticate(request, env)) {
          // fall through to the SPA fallback at the end of fetch()
        } else {
          return handlePublicPost(request, env, year, month, slug)
        }
      }
    }
    if (request.method === 'GET' && pathname === '/sitemap.xml') return handleSitemap(env)
    if (request.method === 'GET' && pathname === '/robots.txt') return handleRobots()
    if (pathname.startsWith('/api/public/')) return handlePublicApi(request, env, pathname)

    // 2. Owner auth (login / me / logout). Login is the only unauthenticated
    // API call; everything else below requires a PAT or an owner session.
    if (pathname.startsWith('/api/auth/')) return handleAuth(request, env, pathname)

    // 3. MCP — same Bearer PAT auth as the REST API (or owner cookie).
    if (pathname === '/mcp') return handleMcp(request, env)

    // 4. REST API.
    // NOTE: /api/v1/posts/:id/shares is handled by handleAdmin, not
    // handlePosts — this branch MUST come first. handlePosts matches any
    // /api/v1/posts/* path and would answer the shares call with
    // { post } and no `shares` key, which used to crash the owner detail
    // view (shares.map on undefined) and blank the whole app.
    if (pathname.startsWith('/api/v1/api-keys') || pathname.includes('/shares')) {
      return handleAdmin(request, env, pathname)
    }
    if (pathname === '/api/v1/uploads') {
      const auth = await authenticate(request, env)
      return handleUploads(request, env, auth)
    }
    if (pathname.startsWith('/api/v1/posts')) {
      const auth = await authenticate(request, env)
      return handlePosts(request, env, auth, pathname)
    }
    if (pathname.startsWith('/api/')) return err(404, 'not found')

    // 4b. Server-rendered home/archive for anonymous visitors (SEO Phase 5).
    // An authenticated owner gets the plain SPA shell, exactly as on /pub/
    // owner views, so a refresh keeps the owner view. Anonymous visitors
    // get the shell with the public post list rendered inside #root; the
    // SPA boots with createRoot and replaces that block on mount, so the
    // app behaves exactly as before. Any SSR failure falls through to the
    // plain shell below — the homepage must never 500.
    if (request.method === 'GET' && (pathname === '/' || pathname === '/archive')) {
      if (!(await authenticate(request, env))) {
        const ssr = await handleListPage(request, env, pathname === '/archive' ? 'archive' : 'home')
        if (ssr) return ssr
      }
      // fall through to the SPA asset fetch below
    }

    // 5. SPA. The shell contains no data (all data comes from the gated
    // API above, or the public API for anonymous visitors), so serving it
    // is safe; the app itself shows the public landing to anonymous
    // visitors and gates editing behind /api/auth/me.
    const asset = await env.ASSETS.fetch(request)
    if (asset.status !== 404) return asset
    return env.ASSETS.fetch(new Request(new URL('/', request.url), request))
  },
}
