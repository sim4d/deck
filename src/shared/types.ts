/** A post is one tile on the deck. */
export interface Post {
  id: string
  slug: string
  title: string
  source_urls: string[]
  discussion_urls: string[]
  summary_url: string | null
  summary_markdown: string
  excerpt: string
  tags: string[]
  cover_url: string | null
  visibility: 'private' | 'public'
  version: number
  created_at: string
  updated_at: string
}

export interface PostInput {
  title: string
  source_urls: string[]
  discussion_urls?: string[]
  summary_url?: string | null
  summary_markdown?: string
  tags?: string[]
  cover_url?: string | null
  visibility?: 'private' | 'public'
}

export interface PostUpdateInput extends Partial<PostInput> {
  version: number
}

export type Scope = 'posts:read' | 'posts:write'

export interface ApiKeyInfo {
  id: string
  name: string
  prefix: string
  scopes: Scope[]
  created_at: string
  expires_at: string | null
  revoked_at: string | null
  last_used_at: string | null
}

export interface ShareInfo {
  id: string
  token: string
  post_id: string
  created_at: string
  expires_at: string | null
  revoked_at: string | null
  url?: string
}
