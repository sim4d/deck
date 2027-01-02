import { useEffect, useState, type ClipboardEvent, type DragEvent } from 'react'
import { renderMarkdown } from '../shared/markdown.js'
import type { ApiKeyInfo, Post, PostInput } from '../shared/types.js'
import { api, type PublicPostSummary } from './api.js'
import { editPostPath, parsePath, postDateParts, privatePostPath, publicPostPath } from './routing.js'

type View =
  | { kind: 'deck' }
  | { kind: 'archive' }
  | { kind: 'detail'; ref: string }
  | { kind: 'edit'; ref?: string }
  | { kind: 'settings' }

// Deck tagline, shown on both the public home and the owner deck view.
const TAGLINE = '有趣的文章与视频，随心不定期更新。'
const SITE_TITLE = 'Simford 的杂货铺'

function pushPath(path: string) {
  if (window.location.pathname !== path) window.history.pushState(null, '', path)
}

function ownerViewFromPath(pathname: string): View {
  const route = parsePath(pathname)
  if (route.kind === 'archive') return { kind: 'archive' }
  if (route.kind === 'new') return { kind: 'edit' }
  if (route.kind === 'settings') return { kind: 'settings' }
  if (route.kind === 'edit') return { kind: 'edit', ref: route.slug }
  if (route.kind === 'public-detail' || route.kind === 'post-detail') {
    return { kind: 'detail', ref: route.slug }
  }
  return { kind: 'deck' }
}

type PublicView = { kind: 'list' } | { kind: 'archive' } | { kind: 'detail'; slug: string }

function publicViewFromPath(pathname: string): PublicView {
  const route = parsePath(pathname)
  if (route.kind === 'archive') return { kind: 'archive' }
  if (route.kind === 'public-detail') return { kind: 'detail', slug: route.slug }
  // Private post URLs (/posts/...) must never expose a post to visitors.
  return { kind: 'list' }
}

function splitLines(v: string): string[] {
  return v.split('\n').map((s) => s.trim()).filter(Boolean)
}
function joinLines(v: string[]): string {
  return v.join('\n')
}

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null)
  const [view, setView] = useState<View>(() => ownerViewFromPath(window.location.pathname))
  const [posts, setPosts] = useState<Post[]>([])
  const [q, setQ] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api.me().then((m) => setAuthed(m.authenticated)).catch(() => setAuthed(false))
  }, [])
  useEffect(() => {
    if (authed) refresh()
  }, [authed])
  // Per-view tab title. Post pages set their own title from PostPage once
  // the post is loaded; non-post views never leak a private post title.
  useEffect(() => {
    if (view.kind === 'deck') document.title = SITE_TITLE
    else if (view.kind === 'archive') document.title = `Archive — ${SITE_TITLE}`
    else if (view.kind === 'edit' || view.kind === 'settings') document.title = SITE_TITLE
  }, [view])
  useEffect(() => {
    function onPop() {
      if (!authed) return
      const next = ownerViewFromPath(window.location.pathname)
      setView(next)
      if (next.kind === 'deck') refresh()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [authed])
  async function refresh() {
    try {
      const { posts } = await api.listPosts()
      setPosts(posts)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed to load posts')
    }
  }
  async function search() {
    const { posts } = await api.listPosts(q ? { q } : {})
    setPosts(posts)
  }
  function goDeck() {
    pushPath('/')
    setView({ kind: 'deck' })
    refresh()
  }
  function goArchive() {
    pushPath('/archive')
    setView({ kind: 'archive' })
    refresh()
  }
  function goNew() {
    pushPath('/new')
    setView({ kind: 'edit' })
  }
  function goSettings() {
    pushPath('/settings')
    setView({ kind: 'settings' })
  }
  function goEdit(post: Post) {
    pushPath(editPostPath(post.slug, post.created_at, post.visibility))
    setView({ kind: 'edit', ref: post.slug })
  }

  if (authed === null) return <Shell><p>LOADING…</p></Shell>
  // Anonymous visitors get the public home, never the private grid:
  // a minimal landing + only visibility='public' posts, with owner login.
  if (!authed) return <PublicHome onLogin={() => { setAuthed(true); refresh() }} />

  return (
    <Shell
      brandHeading={view.kind === 'deck' ? 'h1' : 'p'}
      nav={
        <>
          <button className="btn-ghost px-3 py-2" onClick={goDeck}>DECK</button>
          <button className="btn-ghost px-3 py-2" onClick={goArchive}>ARCHIVE</button>
          <button className="btn-signal px-3 py-2" onClick={goNew}>+ NEW POST</button>
          <button className="btn-ghost px-3 py-2" onClick={goSettings}>SETTINGS</button>
          <button className="btn-ghost px-3 py-2" onClick={() => api.logout().then(() => setAuthed(false))}>LOG OUT</button>
        </>
      }
    >
      {error && <p className="error-box mb-4">{error}</p>}
      {view.kind === 'deck' && (
        <>
          <p className="mb-6 max-w-2xl leading-relaxed" style={{ color: 'var(--secondary)' }}>
            {TAGLINE}
          </p>
          <div className="mb-4 flex gap-2">
            <input className="input" placeholder="SEARCH TITLE / SUMMARY…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search() }} />
            <button className="btn-ghost px-3" onClick={search}>SEARCH</button>
          </div>
          {posts.length === 0 ? (
            <p style={{ color: 'var(--secondary)' }}>No posts yet. Add one, or send an article to an agent with your API key.</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {posts.map((p) => (
                <article
                  key={p.id}
                  className={`tile tile--${p.visibility} cursor-pointer p-4`}
                  onClick={() => {
                    pushPath(p.visibility === 'public' ? publicPostPath(p.slug, p.created_at) : privatePostPath(p.slug, p.created_at))
                    setView({ kind: 'detail', ref: p.slug })
                  }}
                >
                  {p.cover_url && (
                    <img
                      src={p.cover_url}
                      alt={p.title}
                      loading="lazy"
                      style={{ display: 'block', width: 'calc(100% + 2rem)', margin: '-1rem -1rem .75rem -1rem', aspectRatio: '16 / 9', objectFit: 'cover', borderTopLeftRadius: '15px', borderTopRightRadius: '15px' }}
                    />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <p style={{ color: 'var(--signal-text)', fontSize: '.75rem', letterSpacing: '.15em' }}>
                      {p.created_at.slice(0, 10)} {p.tags.map((t) => `#${t}`).join(' ')}
                    </p>
                    {p.visibility === 'private' && (
                      <span className="visibility-chip visibility-chip--private">PRIVATE</span>
                    )}
                  </div>
                  <h2 className="my-2 text-lg font-bold leading-snug">{p.title}</h2>
                  <p style={{ color: 'var(--secondary)' }}>{p.excerpt || '—'}</p>
                  <p className="mt-3 text-sm">
                    {p.source_urls.length} source{p.source_urls.length > 1 ? 's' : ''} · {p.discussion_urls.length} discussion · {p.summary_markdown ? 'summary stored' : 'summary link only'}
                  </p>
                </article>
              ))}
            </div>
          )}
        </>
      )}
      {view.kind === 'archive' && (
        <Archive
          posts={posts}
          onOpen={(p) => {
            pushPath(p.visibility === 'public' ? publicPostPath(p.slug, p.created_at) : privatePostPath(p.slug, p.created_at))
            setView({ kind: 'detail', ref: p.slug })
          }}
        />
      )}
      {view.kind === 'detail' && <Detail refId={view.ref} onBack={goDeck} onEdit={goEdit} />}
      {view.kind === 'edit' && <PostForm postRef={view.ref} onDone={goDeck} onCancel={goDeck} />}
      {view.kind === 'settings' && <Settings />}
    </Shell>
  )
}

/**
 * Floating back-to-top button, rendered once in Shell so it appears on the
 * main page, the post view, and every other Shell page. Hidden at the top
 * of the page; appears once the user has scrolled down past 400px.
 * Clicking it smooth-scrolls to the top (instant when the user prefers
 * reduced motion). Visibility is re-checked on every render as well as on
 * scroll, so navigating to a new view cannot leave a stale visible button.
 */
function BackToTop() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 400)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => { setVisible(window.scrollY > 400) })
  const scrollToTop = () => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
  }
  return (
    <button
      type="button"
      className={`back-to-top${visible ? ' back-to-top--visible' : ''}`}
      aria-label="Back to top / 回到顶部"
      title="Back to top / 回到顶部"
      onClick={scrollToTop}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 19V5" />
        <path d="m5 12 7-7 7 7" />
      </svg>
    </button>
  )
}

function Shell({ children, nav, brandHeading = 'p' }: { children: React.ReactNode; nav?: React.ReactNode; brandHeading?: 'h1' | 'p' }) {
  return (
    <div className="app-column mx-auto max-w-6xl px-4 py-6">
      <header className="mb-6 flex flex-wrap items-center gap-3 border-b pb-4" style={{ borderColor: 'var(--outline)' }}>
        {brandHeading === 'h1'
          ? <h1 className="text-2xl font-black tracking-widest">DECK ▮</h1>
          : <p className="text-2xl font-black tracking-widest">DECK ▮</p>}
        <span style={{ color: 'var(--secondary)' }}>Simford 的杂货铺</span>
        <span className="ml-auto flex gap-2">{nav}</span>
      </header>
      {children}
      <footer className="site-footer">
        <a href="https://sim4ai.com/" target="_blank" rel="noopener noreferrer">更多技术文章：Sim4ai.com</a>
        {' · '}
        <a href="https://news.sim4ai.com/" target="_blank" rel="noopener noreferrer">每日精选 Digest：News.sim4ai.com</a>
        {' · '}
        <a href="https://newsnow.sim4ai.com/" target="_blank" rel="noopener noreferrer">实时热榜：NewsNow.sim4ai.com</a>
      </footer>
      <BackToTop />
    </div>
  )
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  return (
    <Shell>
      <form
        className="tile mx-auto max-w-md p-6"
        onSubmit={async (e) => {
          e.preventDefault()
          setError('')
          try { await api.login(password); onDone() } catch { setError('Invalid password. If the worker secret DECK_OWNER_PASSWORD is not set, login always fails.') }
        }}
      >
        <h2 className="mb-4 text-lg font-bold">OWNER LOGIN</h2>
        <p className="mb-4 text-sm" style={{ color: 'var(--secondary)' }}>Single owner. The password is the Worker secret DECK_OWNER_PASSWORD — it is never stored in the repo.</p>
        <input className="input" type="password" autoFocus placeholder="Owner password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error-text mt-3">{error}</p>}
        <button className="btn-signal mt-4 w-full py-2" type="submit">LOG IN</button>
      </form>
    </Shell>
  )
}

/**
 * The post page, shared by the owner detail view and the public detail
 * view: banner (title, date, tags, copy link), cover image, rendered
 * summary markdown, then a links footer (SOURCES / DISCUSSION / SUMMARY
 * FILE, labelled, full URLs, copyable). Same layout as the server share
 * page (/p/:token, /pub/:yyyy/:mm/:slug) — a friend gets the whole topic
 * from this one page, in either place.
 */
function PostPage({ post, onBack }: { post: Post; onBack: () => void }) {
  const hasLinks = post.source_urls.length > 0 || post.discussion_urls.length > 0 || Boolean(post.summary_url)
  const [related, setRelated] = useState<PublicPostSummary[]>([])
  const tagKey = post.tags.join('\u0000')
  useEffect(() => {
    document.title = `${post.title} — ${SITE_TITLE}`
  }, [post.title])
  useEffect(() => {
    let cancelled = false
    const tags = post.tags
    api.listPublicPosts()
      .then(({ posts }) => {
        if (cancelled) return
        const overlap = (p: PublicPostSummary) => p.tags.filter((t) => tags.includes(t)).length
        const others = posts
          .filter((p) => p.slug !== post.slug)
          .sort((a, b) => overlap(b) - overlap(a) || b.created_at.localeCompare(a.created_at))
        setRelated(others.slice(0, 3))
      })
      .catch(() => { if (!cancelled) setRelated([]) })
    return () => { cancelled = true }
  }, [post.slug, tagKey])
  return (
    <div>
      <button className="btn-text px-3 py-2" onClick={onBack}>← Back to Deck / 返回 Deck</button>
      <header className="banner mt-4">
        <p className="banner-meta">DECK ▮ {post.created_at.slice(0, 10)}{post.tags.length ? ` · ${post.tags.map((t) => `#${t}`).join(' ')}` : ''}</p>
        <div className="title-row">
          <h1>{post.title}</h1>
          {post.visibility === 'private' && (
            <span className="visibility-chip visibility-chip--private" style={{ marginTop: '.4rem' }}>PRIVATE</span>
          )}
          <CopyButton url={window.location.href} label="COPY LINK / 复制链接" />
        </div>
      </header>
      {post.cover_url && (
        <img
          src={post.cover_url}
          alt={post.title}
          className="mb-6 w-full rounded-2xl border"
          style={{ display: 'block', aspectRatio: '16 / 9', objectFit: 'cover', borderColor: 'var(--outline)' }}
        />
      )}
      {post.summary_markdown ? (
        <main className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(post.summary_markdown) }} />
      ) : !post.cover_url ? (
        <p style={{ color: 'var(--secondary)' }}>No summary stored in the deck — open the summary file link below.</p>
      ) : null}
      {hasLinks && (
        <footer className="links-footer">
          <p className="links-footer-heading">SOURCES / 来源链接</p>
          <LinkRows label="SOURCE" urls={post.source_urls} />
          <LinkRows label="DISCUSSION" urls={post.discussion_urls} />
          {post.summary_url && <LinkRows label="SUMMARY FILE" urls={[post.summary_url]} />}
        </footer>
      )}
      {related.length > 0 && (
        <section className="related-posts">
          <p className="related-heading">更多文章 / MORE FROM THE DECK</p>
          <ul>
            {related.map((p) => (
              <li key={p.id}><a href={publicPostPath(p.slug, p.created_at)}>{p.title}</a></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function CopyButton({ url, label = 'COPY / 复制' }: { url: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="copy-btn"
      title="Copy link / 复制链接"
      onClick={async () => {
        try { await navigator.clipboard.writeText(url) } catch { /* clipboard unavailable; the URL text itself is selectable */ }
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? 'COPIED ✓' : label}
    </button>
  )
}

function LinkRows({ label, urls }: { label: string; urls: string[] }) {
  if (!urls.length) return null
  return (
    <>
      {urls.map((u) => (
        <div key={u} className="link-row">
          <span className="link-label">{label}</span>
          <a className="link-url" href={u} target="_blank" rel="noopener noreferrer">{u}</a>
        </div>
      ))}
    </>
  )
}

function Detail({ refId, onBack, onEdit }: { refId: string; onBack: () => void; onEdit: (post: Post) => void }) {
  const [post, setPost] = useState<Post | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    setPost(null)
    setError('')
    api.getPost(refId)
      .then(({ post }) => { if (!cancelled) setPost(post) })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'load failed') })
    return () => { cancelled = true }
  }, [refId])
  if (error) return <p className="error-text">{error}</p>
  if (!post) return <p>LOADING…</p>
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-2">
        <button className="btn-ghost px-3 py-2" onClick={() => onEdit(post)}>EDIT</button>
        <span className="self-center text-sm" style={{ color: 'var(--muted)' }}>v{post.version}</span>
      </div>
      <PostPage post={post} onBack={onBack} />
    </div>
  )
}

function PublicDetail({ slug, onBack }: { slug: string; onBack: () => void }) {
  const [post, setPost] = useState<Post | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api.getPublicPost(slug).then(({ post }) => setPost(post)).catch(() => setError('This post is not public. / 此文章未公开。'))
  }, [slug])
  if (error) return <p className="error-text">{error}</p>
  if (!post) return <p>LOADING…</p>
  return <PostPage post={post} onBack={onBack} />
}

/**
 * Public home for anonymous visitors. It shows a minimal landing and
 * ONLY posts whose visibility is 'public' — never the private grid.
 * If nothing is public, it says so plainly and points share-link holders
 * at their link. The owner logs in from here.
 */
function PublicHome({ onLogin }: { onLogin: () => void }) {
  const [posts, setPosts] = useState<PublicPostSummary[]>([])
  const [view, setView] = useState<PublicView>(() => publicViewFromPath(window.location.pathname))
  const [showLogin, setShowLogin] = useState(false)
  useEffect(() => {
    api.listPublicPosts().then(({ posts }) => setPosts(posts)).catch(() => setPosts([]))
  }, [])
  useEffect(() => {
    function onPop() {
      setView(publicViewFromPath(window.location.pathname))
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => {
    if (view.kind === 'list') document.title = SITE_TITLE
    else if (view.kind === 'archive') document.title = `Archive — ${SITE_TITLE}`
  }, [view])
  function goList() {
    pushPath('/')
    setView({ kind: 'list' })
  }
  function goArchive() {
    pushPath('/archive')
    setView({ kind: 'archive' })
  }
  return (
    <Shell
      brandHeading={view.kind === 'list' ? 'h1' : 'p'}
      nav={
        <>
          <button className="btn-ghost px-3 py-2" onClick={goArchive}>ARCHIVE</button>
          <button className="btn-signal px-3 py-2" onClick={() => setShowLogin((v) => !v)}>OWNER LOGIN</button>
        </>
      }
    >
      {showLogin && <Login onDone={onLogin} />}
      {view.kind === 'detail' ? (
        <PublicDetail slug={view.slug} onBack={goList} />
      ) : view.kind === 'archive' ? (
        <Archive
          posts={posts}
          onOpen={(p) => {
            pushPath(publicPostPath(p.slug, p.created_at))
            setView({ kind: 'detail', slug: p.slug })
          }}
        />
      ) : (
        <>
          <p className="mb-6 max-w-2xl leading-relaxed" style={{ color: 'var(--secondary)' }}>
            {TAGLINE}
          </p>
          {posts.length === 0 ? (
            <p style={{ color: 'var(--secondary)' }}>No public posts yet. / 暂无公开文章。</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {posts.map((p) => (
                <article
                  key={p.id}
                  className="tile tile--public cursor-pointer p-4"
                  onClick={() => {
                    pushPath(publicPostPath(p.slug, p.created_at))
                    setView({ kind: 'detail', slug: p.slug })
                  }}
                >
                  {p.cover_url && (
                    <img
                      src={p.cover_url}
                      alt={p.title}
                      loading="lazy"
                      style={{ display: 'block', width: 'calc(100% + 2rem)', margin: '-1rem -1rem .75rem -1rem', aspectRatio: '16 / 9', objectFit: 'cover', borderTopLeftRadius: '15px', borderTopRightRadius: '15px' }}
                    />
                  )}
                  <p style={{ color: 'var(--signal-text)', fontSize: '.75rem', letterSpacing: '.15em' }}>
                    {p.created_at.slice(0, 10)} {p.tags.map((t) => `#${t}`).join(' ')}
                  </p>
                  <h2 className="my-2 text-lg font-bold leading-snug">{p.title}</h2>
                  <p style={{ color: 'var(--secondary)' }}>{p.excerpt || '—'}</p>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </Shell>
  )
}

type ArchivePost = { id: string; slug: string; title: string; created_at: string; visibility?: string }

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function Archive({ posts, onOpen }: { posts: ArchivePost[]; onOpen: (p: ArchivePost) => void }) {
  const years = new Map<string, Map<string, ArchivePost[]>>()
  for (const post of posts) {
    const { year, month } = postDateParts(post.created_at)
    let months = years.get(year)
    if (!months) { months = new Map(); years.set(year, months) }
    const items = months.get(month)
    if (items) items.push(post)
    else months.set(month, [post])
  }
  const sortedYears = [...years.keys()].sort((a, b) => b.localeCompare(a))
  if (posts.length === 0) return <p style={{ color: 'var(--secondary)' }}>No posts yet. / 暂无文章。</p>
  return (
    <div>
      <h2 className="mb-4 text-xl font-bold">ARCHIVE</h2>
      {sortedYears.map((year) => {
        const months = years.get(year)!
        const sortedMonths = [...months.keys()].sort((a, b) => b.localeCompare(a))
        return (
          <section key={year} className="mb-8">
            <h3 className="archive-year mb-3 border-b pb-2 text-2xl font-bold" style={{ borderColor: 'var(--outline)' }}>{year}</h3>
            {sortedMonths.map((month) => {
              const items = months.get(month)!.slice().sort((a, b) => b.created_at.localeCompare(a.created_at))
              const monthLabel = MONTH_NAMES[Number(month) - 1] ?? month
              return (
                <div key={month} className="mb-5">
                  <h4 className="archive-month mb-2 text-sm font-semibold uppercase tracking-wider">
                    {monthLabel} · {items.length} post{items.length === 1 ? '' : 's'}
                  </h4>
                  <ul className="tile list-none p-4">
                    {items.map((p) => {
                      const href = p.visibility === 'private'
                        ? privatePostPath(p.slug, p.created_at)
                        : publicPostPath(p.slug, p.created_at)
                      return (
                        <li key={p.id} className="border-t py-2 first:border-t-0 first:pt-0 last:pb-0" style={{ borderColor: 'var(--border)' }}>
                          <a
                            className="archive-title"
                            href={href}
                            onClick={(e) => {
                              e.preventDefault()
                              onOpen(p)
                            }}
                          >
                            {p.title}
                          </a>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function PostForm({ postRef, onDone, onCancel }: { postRef?: string; onDone: () => void; onCancel: () => void }) {
  const [post, setPost] = useState<Post | null>(null)
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [source, setSource] = useState('')
  const [discussion, setDiscussion] = useState('')
  const [summary, setSummary] = useState('')
  const [tags, setTags] = useState('')
  const [coverUrl, setCoverUrl] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [dragging, setDragging] = useState(false)
  const [isPublic, setIsPublic] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!postRef) return
    api.getPost(postRef).then(({ post }) => {
      setPost(post); setTitle(post.title); setSlug(post.slug); setSource(joinLines(post.source_urls)); setDiscussion(joinLines(post.discussion_urls))
      setSummary(post.summary_markdown); setTags(post.tags.join(', '))
      setIsPublic(post.visibility === 'public')
      setCoverUrl(post.cover_url ?? '')
    })
  }, [postRef])
  useEffect(() => {
    if (!imageFile) { setPreviewUrl(''); return }
    const url = URL.createObjectURL(imageFile)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [imageFile])
  // Autosave draft locally only (never to the server until Save).
  useEffect(() => {
    if (!postRef) localStorage.setItem('deck-draft', JSON.stringify({ title, source, discussion, summary, tags }))
  }, [postRef, title, source, discussion, summary, tags])
  function chooseFile(file: File | null | undefined) {
    if (!file) return
    if (file.type && !file.type.startsWith('image/')) {
      setError('Please choose an image file (JPEG, PNG, WebP, GIF or AVIF).')
      return
    }
    setError('')
    setImageFile(file)
    setCoverUrl('')
  }
  function clearPicture() {
    setImageFile(null)
    setCoverUrl('')
  }
  function onPaste(e: ClipboardEvent<HTMLDivElement>) {
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item && item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) { e.preventDefault(); chooseFile(file); return }
      }
    }
  }
  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) chooseFile(file)
  }
  async function save() {
    setError('')
    try {
      let finalCoverUrl: string | null = coverUrl.trim() || null
      if (imageFile) {
        const uploaded = await api.uploadImage(imageFile)
        finalCoverUrl = uploaded.url
      }
      const input: PostInput = {
        title, source_urls: splitLines(source), discussion_urls: splitLines(discussion),
        summary_markdown: summary,
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        cover_url: finalCoverUrl,
        visibility: isPublic ? 'public' : 'private',
      }
      if (postRef && post) await api.updatePost(postRef, { ...input, slug: slug.trim() || post.slug, version: post.version })
      else await api.createPost(input)
      localStorage.removeItem('deck-draft')
      onDone()
    } catch (e) { setError(e instanceof Error ? e.message : 'save failed') }
  }
  return (
    <div className="tile p-4" onPaste={onPaste}>
      <h2 className="mb-4 text-lg font-bold">{postRef ? 'EDIT POST' : 'NEW POST'}</h2>
      <label className="mb-3 block">TITLE *<input className="input mt-1" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      {postRef && <label className="mb-3 block">SLUG / 链接后缀 — changing this changes the post's URL<input className="input mt-1" value={slug} onChange={(e) => setSlug(e.target.value)} /></label>}
      <label className="mb-3 block">SOURCE URLS — one per line (required unless a picture is attached)<textarea className="input mt-1" rows={3} value={source} onChange={(e) => setSource(e.target.value)} placeholder="https://…article or video" /></label>
      <label className="mb-3 block">DISCUSSION URLS — one per line<textarea className="input mt-1" rows={2} value={discussion} onChange={(e) => setDiscussion(e.target.value)} placeholder="https://news.ycombinator.com/item?id=…" /></label>
      <label className="mb-3 block">SUMMARY MARKDOWN — full Chinese summary (stored in the deck)<textarea className="input mt-1" rows={14} value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
      <label className="mb-3 block">TAGS — comma separated<input className="input mt-1" value={tags} onChange={(e) => setTags(e.target.value)} /></label>
      <div className="mb-3">
        <p className="mb-1">PICTURE — drop an image, paste from clipboard, or choose a file (max 10 MB)</p>
        <div
          className="rounded-xl border border-dashed p-4 text-center"
          style={{ borderColor: dragging ? 'var(--primary)' : 'var(--outline)', background: 'var(--surface)' }}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          tabIndex={0}
        >
          <input type="file" accept="image/*" onChange={(e) => { chooseFile(e.target.files?.[0]); e.target.value = '' }} />
          <p className="mt-2 text-sm" style={{ color: 'var(--secondary)' }}>Drag an image here or paste it from the clipboard.</p>
        </div>
        {imageFile && previewUrl && (
          <div className="mt-3">
            <img src={previewUrl} alt="Selected picture preview" style={{ display: 'block', maxWidth: '100%', maxHeight: '16rem', borderRadius: '12px', border: '1px solid var(--outline)' }} />
            <p className="mt-1 text-sm">{imageFile.name} · {formatBytes(imageFile.size)}</p>
          </div>
        )}
        {!imageFile && coverUrl && (
          <div className="mt-3">
            <img src={coverUrl} alt="Current picture" style={{ display: 'block', maxWidth: '100%', maxHeight: '16rem', borderRadius: '12px', border: '1px solid var(--outline)' }} />
          </div>
        )}
        {(imageFile || coverUrl) && (
          <button type="button" className="btn-ghost mt-2 px-3 py-2" onClick={clearPicture}>REMOVE PICTURE</button>
        )}
        <label className="mb-1 mt-3 block">or paste an image URL
          <input
            className="input mt-1"
            value={coverUrl}
            onChange={(e) => { setCoverUrl(e.target.value); if (e.target.value) setImageFile(null) }}
            placeholder="https://…image.jpg"
          />
        </label>
      </div>
      <label className="mb-3 flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
        <span>PUBLIC / 公开 — anyone can read this post without logging in. Leave unchecked to keep it private (owner only).</span>
      </label>
      {error && <p className="error-text mb-3">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-signal px-4 py-2" onClick={save}>SAVE</button>
        <button className="btn-text px-4 py-2" onClick={onCancel}>CANCEL</button>
        {postRef && post && <button className="btn-ghost ml-auto px-4 py-2" onClick={async () => { if (confirm('Delete this post?')) { await api.deletePost(postRef); onDone() } }}>DELETE</button>}
      </div>
    </div>
  )
}

function Settings() {
  const [keys, setKeys] = useState<ApiKeyInfo[]>([])
  const [name, setName] = useState('')
  const [newKey, setNewKey] = useState('')
  const [error, setError] = useState('')
  // Three lines the agent needs: setup instructions, MCP endpoint (url=),
  // key (key=). The heading above the box is a label, not part of this text.
  // The README URL is the upstream repo; forkers can point it at their fork.
  const connectText = newKey ? `follow https://github.com/sim4d/deck/blob/main/README.md to setup MCP\nurl="${window.location.origin}/mcp"\nkey="${newKey}"` : ''
  useEffect(() => { api.listKeys().then(({ api_keys }) => setKeys(api_keys)).catch((e) => setError(e instanceof Error ? e.message : 'load failed')) }, [])
  return (
    <div className="tile p-4">
      <h2 className="mb-2 text-lg font-bold">API KEYS</h2>
      <p className="mb-4 text-sm" style={{ color: 'var(--secondary)' }}>
        Give one key per agent. The agent needs DECK_BASE_URL=https://deck.sim4ai.com and this key — no OAuth, no per-agent registration.
        A key is shown once, right after minting. Treat it like a password; revoke it if it leaks.
      </p>
      {error && <p className="error-text mb-3">{error}</p>}
      {newKey && (
        <>
          <p className="mb-2">NEW KEY — copy it now, it will never be shown again. Paste these 3 lines into your AI agent in one go:</p>
          <div className="mb-3 border p-3" style={{ borderColor: 'var(--outline)' }}>
            <pre className="mb-2 break-all whitespace-pre-wrap text-sm">{connectText}</pre>
            <CopyButton url={connectText} label="COPY / 复制" />
          </div>
        </>
      )}
      <div className="mb-4 flex gap-2">
        <input className="input" placeholder="Key name, e.g. Muse / Pi / Gemini" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-signal px-4" onClick={async () => {
          if (!name.trim()) return
          const { key } = await api.mintKey(name.trim(), ['posts:read', 'posts:write'])
          setNewKey(key); setName('')
          api.listKeys().then(({ api_keys }) => setKeys(api_keys))
        }}>MINT KEY</button>
      </div>
      <ul>
        {keys.map((k) => (
          <li key={k.id} className="flex flex-wrap gap-3 border-t py-2" style={{ borderColor: 'var(--line)' }}>
            <span>{k.name} · {k.prefix}… · {k.scopes.join(', ')}</span>
            <span style={{ color: 'var(--muted)' }}>{k.revoked_at ? `revoked ${k.revoked_at.slice(0, 10)}` : `created ${k.created_at.slice(0, 10)}`}{k.last_used_at ? ` · last used ${k.last_used_at.slice(0, 10)}` : ''}</span>
            {!k.revoked_at && <button className="ml-auto underline" onClick={async () => { await api.revokeKey(k.id); api.listKeys().then(({ api_keys }) => setKeys(api_keys)) }}>revoke</button>}
          </li>
        ))}
      </ul>
    </div>
  )
}
