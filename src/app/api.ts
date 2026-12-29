import type { ApiKeyInfo, Post, PostInput, ShareInfo } from '../shared/types.js'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'include', ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error((data.error as string) || `request failed (${res.status})`)
  return data as T
}

export interface PublicPostSummary {
  id: string
  slug: string
  title: string
  excerpt: string
  tags: string[]
  source_urls: string[]
  discussion_urls: string[]
  summary_url: string | null
  cover_url: string | null
  created_at: string
}

export const api = {
  // Public (no auth): only visibility='public' posts, never the private deck.
  listPublicPosts: () => req<{ posts: PublicPostSummary[] }>('/api/public/posts'),
  getPublicPost: (slug: string) => req<{ post: Post }>(`/api/public/posts/${encodeURIComponent(slug)}`),
  me: () => req<{ authenticated: boolean; owner: boolean }>('/api/auth/me'),
  login: (password: string) => req<{ ok: boolean }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
  logout: () => req<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: '{}' }),
  listPosts: (params: { tag?: string; q?: string } = {}) => {
    const qs = new URLSearchParams(params as Record<string, string>).toString()
    return req<{ posts: Post[]; total: number }>(`/api/v1/posts${qs ? `?${qs}` : ''}`)
  },
  getPost: (id: string) => req<{ post: Post }>(`/api/v1/posts/${encodeURIComponent(id)}`),
  createPost: (input: PostInput) => req<{ post: Post }>('/api/v1/posts', { method: 'POST', body: JSON.stringify(input) }),
  uploadImage: async (file: File): Promise<{ url: string; key: string }> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch('/api/v1/uploads', { method: 'POST', credentials: 'include', body: form })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) throw new Error((data.error as string) || `upload failed (${res.status})`)
    return data as { url: string; key: string }
  },
  updatePost: (id: string, input: PostInput & { version: number; slug?: string }) =>
    req<{ post: Post }>(`/api/v1/posts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }),
  deletePost: (id: string) => req<{ deleted: boolean }>(`/api/v1/posts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listKeys: () => req<{ api_keys: ApiKeyInfo[] }>('/api/v1/api-keys'),
  mintKey: (name: string, scopes: string[], expires_in_days?: number) =>
    req<{ api_key: ApiKeyInfo; key: string }>('/api/v1/api-keys', { method: 'POST', body: JSON.stringify({ name, scopes, expires_in_days }) }),
  revokeKey: (id: string) => req<{ revoked: boolean }>(`/api/v1/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listShares: (postId: string) => req<{ shares: ShareInfo[] }>(`/api/v1/posts/${encodeURIComponent(postId)}/shares`),
  createShare: (postId: string, expires_in_days?: number) =>
    req<{ share: ShareInfo }>(`/api/v1/posts/${encodeURIComponent(postId)}/shares`, { method: 'POST', body: JSON.stringify({ expires_in_days }) }),
  revokeShare: (postId: string, shareId: string) =>
    req<{ revoked: boolean }>(`/api/v1/posts/${encodeURIComponent(postId)}/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' }),
}
