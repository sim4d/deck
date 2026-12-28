import { describe, expect, it } from 'vitest'
import { editPostPath, parsePath, postDateParts, privatePostPath, publicPostPath } from '../src/app/routing.js'

describe('parsePath', () => {
  it('maps / to the deck/list view', () => {
    expect(parsePath('/')).toEqual({ kind: 'deck' })
  })

  it('maps /archive to the archive view', () => {
    expect(parsePath('/archive')).toEqual({ kind: 'archive' })
    expect(parsePath('/archive/')).toEqual({ kind: 'archive' })
  })

  it('maps /pub/<yyyy>/<mm>/<slug> to the public detail view', () => {
    expect(parsePath('/pub/2026/12/my-post')).toEqual({ kind: 'public-detail', year: '2026', month: '12', slug: 'my-post' })
    expect(parsePath('/pub/2026/12/中文标题')).toEqual({ kind: 'public-detail', year: '2026', month: '12', slug: '中文标题' })
    expect(parsePath('/pub/2026/12/a%20b')).toEqual({ kind: 'public-detail', year: '2026', month: '12', slug: 'a b' })
  })

  it('maps /posts/<yyyy>/<mm>/<slug> to the owner post detail view', () => {
    expect(parsePath('/posts/2026/12/private-post')).toEqual({ kind: 'post-detail', year: '2026', month: '12', slug: 'private-post' })
    expect(parsePath('/posts/2026/12/%E4%B8%AD%E6%96%87')).toEqual({ kind: 'post-detail', year: '2026', month: '12', slug: '中文' })
  })

  it('maps /new and /settings to the form views', () => {
    expect(parsePath('/new')).toEqual({ kind: 'new' })
    expect(parsePath('/settings')).toEqual({ kind: 'settings' })
    expect(parsePath('/new/extra')).toEqual({ kind: 'deck' })
  })

  it('maps /pub/.../edit and /posts/.../edit to the edit view', () => {
    expect(parsePath('/pub/2026/12/my-post/edit')).toEqual({ kind: 'edit', slug: 'my-post' })
    expect(parsePath('/posts/2026/12/private-post/edit')).toEqual({ kind: 'edit', slug: 'private-post' })
    expect(parsePath('/pub/2026/12/a%20b/edit')).toEqual({ kind: 'edit', slug: 'a b' })
    // Malformed edit paths fall back to the deck/list view.
    expect(parsePath('/pub/2026/13/my-post/edit')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/2026/12/my-post/delete')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/2026/12/my-post/edit/extra')).toEqual({ kind: 'deck' })
  })

  it('builds edit URLs from the detail URL plus /edit', () => {
    expect(editPostPath('my-post', '2026-12-28T00:00:00.000Z', 'public')).toBe('/pub/2026/12/my-post/edit')
    expect(editPostPath('my-post', '2026-12-28T00:00:00.000Z', 'private')).toBe('/posts/2026/12/my-post/edit')
  })

  it('does not support legacy undated /pub/<slug> or /posts/<slug> paths', () => {
    expect(parsePath('/pub/my-post')).toEqual({ kind: 'deck' })
    expect(parsePath('/posts/private-post')).toEqual({ kind: 'deck' })
  })

  it('maps unknown and malformed paths to the deck/list view', () => {
    expect(parsePath('/unknown')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/')).toEqual({ kind: 'deck' })
    expect(parsePath('/posts/a/b')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/2026/12/')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/26/12/my-post')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/2026/13/my-post')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/2026/12/a/b')).toEqual({ kind: 'deck' })
    expect(parsePath('/other/slug')).toEqual({ kind: 'deck' })
    expect(parsePath('/pub/2026/12/%E0%A4%A')).toEqual({ kind: 'public-detail', year: '2026', month: '12', slug: '%E0%A4%A' })
  })

  it('builds dated post paths with encoded slugs from created_at', () => {
    expect(publicPostPath('a b', '2026-12-28T00:00:00.000Z')).toBe('/pub/2026/12/a%20b')
    expect(privatePostPath('a b', '2026-12-28T00:00:00.000Z')).toBe('/posts/2026/12/a%20b')
    expect(postDateParts('2026-01-05T23:59:59.000Z')).toEqual({ year: '2026', month: '01' })
  })
})
