/** Tiny in-memory D1 stand-in for tests. It only understands the exact
 * queries the code under test issues — that is the point: a test that
 * changes a query must update this mock, so SQL drift is visible. */
import type { D1Database, D1PreparedStatement } from '../src/worker/d1.js'

export interface Row { [k: string]: unknown }

export class MockD1 implements D1Database {
  posts: Row[] = []
  apiKeys: Row[] = []
  shares: Row[] = []
  sessions: Row[] = []
  /** Number of exec() calls, for verifying the once-per-isolate guard. */
  execCalls = 0
  /** SQL passed to the most recent exec() call. */
  lastExecSql = ''

  async exec(sql: string): Promise<{ count: number; duration: number }> {
    this.execCalls++
    this.lastExecSql = sql
    return { count: 1, duration: 0 }
  }

  prepare(sql: string): D1PreparedStatement {
    const db = this
    let args: unknown[] = []
    const stmt: D1PreparedStatement = {
      bind(...a: unknown[]) { args = a; return stmt },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        if (sql.includes('FROM api_keys WHERE key_hash')) {
          return (db.apiKeys.find((r) => r.key_hash === args[0]) as T | undefined) ?? null
        }
        if (sql.includes('FROM sessions WHERE token_hash')) {
          return (db.sessions.find((r) => r.token_hash === args[0]) as T | undefined) ?? null
        }
        if (sql.includes('FROM shares s JOIN posts p')) {
          const s = db.shares.find((r) => r.token === args[0] && !r.revoked_at)
          if (!s) return null
          const p = db.posts.find((r) => r.id === s.post_id && !r.deleted_at)
          if (!p) return null
          return { ...s, ...p } as T
        }
        if (sql.includes('FROM posts WHERE (id = ? OR slug = ?)')) {
          return (db.posts.find((r) => (r.id === args[0] || r.slug === args[0]) && !r.deleted_at) as T | undefined) ?? null
        }
        if (sql.includes("visibility = 'public'") && sql.includes('FROM posts WHERE slug = ?')) {
          return (db.posts.find((r) => r.slug === args[0] && r.visibility === 'public' && !r.deleted_at) as T | undefined) ?? null
        }
        if (sql.includes('FROM posts WHERE slug = ?') && sql.includes('id != ?')) {
          // Slug-uniqueness check on rename: another post holding this slug?
          return (db.posts.find((r) => r.slug === args[0] && r.id !== args[1]) as T | undefined) ?? null
        }
        if (sql.includes('FROM posts WHERE slug = ?')) {
          return (db.posts.find((r) => r.slug === args[0]) as T | undefined) ?? null
        }
        if (sql.includes('FROM posts WHERE id = ?')) {
          return (db.posts.find((r) => r.id === args[0] && !r.deleted_at) as T | undefined) ?? null
        }
        if (sql.includes('COUNT(*)')) return { n: db.posts.filter((r) => !r.deleted_at).length } as T
        return null
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }> {
        if (sql.includes('FROM shares WHERE post_id')) {
          return { results: db.shares.filter((r) => r.post_id === args[0]) as T[], success: true }
        }
        if (sql.includes('FROM posts') && sql.includes('deleted_at IS NOT NULL') && sql.includes('slug LIKE ?')) {
          const like = args[0] as string
          const prefix = like.endsWith('%') ? like.slice(0, -1) : like
          const cutoff = args[1] as string
          const rows = db.posts
            .filter((r) => r.deleted_at != null && typeof r.slug === 'string' && r.slug.startsWith(prefix) && (r.deleted_at as string) < cutoff)
            .sort((a, b) => String(a.deleted_at).localeCompare(String(b.deleted_at)))
          return { results: rows as T[], success: true }
        }
        if (sql.includes('FROM posts')) {
          const rows = db.posts.filter((r) => !r.deleted_at)
          if (sql.includes("visibility = 'public'")) return { results: rows.filter((r) => r.visibility === 'public') as T[], success: true }
          return { results: rows as T[], success: true }
        }
        if (sql.includes('FROM api_keys')) return { results: db.apiKeys as T[], success: true }
        return { results: [], success: true }
      },
      async run(): Promise<{ success: boolean }> {
        if (sql.startsWith('INSERT INTO api_keys')) {
          db.apiKeys.push({ id: args[0], name: args[1], prefix: args[2], key_hash: args[3], scopes: args[4], created_at: args[5], expires_at: args[6], revoked_at: null, last_used_at: null })
        } else if (sql.startsWith('UPDATE api_keys SET last_used_at')) {
          const k = db.apiKeys.find((r) => r.id === args[1]); if (k) k.last_used_at = args[0]
        } else if (sql.startsWith('INSERT INTO sessions')) {
          db.sessions.push({ id: args[0], token_hash: args[1], created_at: args[2], expires_at: args[3], revoked_at: null })
        } else if (sql.startsWith('INSERT INTO shares')) {
          db.shares.push({ id: args[0], token: args[1], post_id: args[2], created_at: args[3], expires_at: args[4], revoked_at: null })
        } else if (sql.startsWith('INSERT INTO posts')) {
          db.posts.push({ id: args[0], slug: args[1], title: args[2], source_urls: args[3], discussion_urls: args[4], summary_url: args[5], summary_markdown: args[6], excerpt: args[7], tags: args[8], cover_url: args[9], visibility: args[10], version: 1, created_at: args[11], updated_at: args[12], deleted_at: null })
        } else if (sql.startsWith('UPDATE posts SET deleted_at')) {
          const p = db.posts.find((r) => r.id === args[1])
          if (p) {
            p.deleted_at = args[0]
            p.version = ((p.version as number) ?? 1) + 1
          }
        } else if (sql.startsWith('UPDATE posts SET')) {
          // REST + MCP post update bind order: slug, title, source_urls,
          // discussion_urls, summary_url, summary_markdown, excerpt, tags,
          // cover_url, visibility, updated_at, id, version.
          const p = db.posts.find((r) => r.id === args[11] && (r.version as number) === args[12])
          if (p) {
            p.slug = args[0]; p.title = args[1]; p.source_urls = args[2]; p.discussion_urls = args[3]
            p.summary_url = args[4]; p.summary_markdown = args[5]; p.excerpt = args[6]; p.tags = args[7]
            p.cover_url = args[8]; p.visibility = args[9]; p.updated_at = args[10]
            p.version = (p.version as number) + 1
          }
        } else if (sql.startsWith('DELETE FROM shares WHERE post_id')) {
          db.shares = db.shares.filter((r) => r.post_id !== args[0])
        } else if (sql.startsWith('DELETE FROM posts WHERE id')) {
          db.posts = db.posts.filter((r) => r.id !== args[0])
        }
        return { success: true }
      },
    }
    return stmt
  }
}
