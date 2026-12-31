import { describe, expect, it } from 'vitest'
import { isValidSlug, makeExcerpt, slugify, stripMarkdown, validatePostInput } from '../src/shared/validation.js'

const good = {
  title: 'Test post',
  source_urls: ['https://example.com/article'],
  discussion_urls: ['https://news.ycombinator.com/item?id=51072633'],
  summary_url: 'https://a4e153fa6b53e0d56.app.workbuddy.host/?sharecode=3CE2B3BCW5',
  summary_markdown: '# 摘要\n\n这是一篇**中文**摘要。',
  tags: ['ai', 'reading'],
}

describe('validatePostInput', () => {
  it('accepts a complete post', () => {
    const r = validatePostInput(good)
    expect(r.ok).toBe(true)
  })
  it('rejects a missing title', () => {
    expect(validatePostInput({ ...good, title: '  ' }).ok).toBe(false)
  })
  it('rejects empty source_urls when there is no picture', () => {
    expect(validatePostInput({ ...good, source_urls: [] }).ok).toBe(false)
  })
  it('accepts a picture-only post (title + cover_url, no source_urls)', () => {
    const r = validatePostInput({ title: 'Beijing 798 sunrise', cover_url: 'https://deck.sim4ai.com/img/img/a.webp' })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.source_urls).toEqual([])
      expect(r.value.cover_url).toBe('https://deck.sim4ai.com/img/img/a.webp')
    }
    expect(validatePostInput({ title: 'Pic', source_urls: [], cover_url: 'https://example.com/p.png' }).ok).toBe(true)
  })
  it('rejects a post with neither source_urls nor cover_url', () => {
    const r = validatePostInput({ title: 'Nothing here' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/at least one source URL or a picture/i)
  })
  it('rejects a bad cover_url', () => {
    expect(validatePostInput({ ...good, cover_url: 'javascript:alert(1)' }).ok).toBe(false)
    expect(validatePostInput({ ...good, cover_url: 'not-a-url' }).ok).toBe(false)
    expect(validatePostInput({ title: 'Pic', cover_url: 'ftp://example.com/p.png' }).ok).toBe(false)
  })
  it('rejects non-http source urls', () => {
    expect(validatePostInput({ ...good, source_urls: ['javascript:alert(1)'] }).ok).toBe(false)
    expect(validatePostInput({ ...good, source_urls: ['ftp://example.com/x'] }).ok).toBe(false)
  })
  it('rejects a bad visibility value', () => {
    expect(validatePostInput({ ...good, visibility: 'everyone' }).ok).toBe(false)
  })
  it('defaults optional fields (new posts are private unless Public is selected)', () => {
    const r = validatePostInput({ title: 'T', source_urls: ['https://example.com'] })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.discussion_urls).toEqual([])
      expect(r.value.visibility).toBe('private')
      expect(r.value.summary_url).toBeNull()
    }
  })
  it('keeps an explicitly selected public visibility', () => {
    const r = validatePostInput({ ...good, visibility: 'public' })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.visibility).toBe('public')
  })
  it('dedupes urls and caps tags', () => {
    const r = validatePostInput({ ...good, source_urls: [good.source_urls[0], good.source_urls[0]] })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.source_urls).toHaveLength(1)
  })
})

describe('excerpt / slug', () => {
  it('strips markdown for the excerpt', () => {
    expect(makeExcerpt('# 标题\n\n**加粗**文字')).toBe('标题 加粗文字')
    expect(stripMarkdown('[link](https://example.com) text')).toBe('link text')
  })
  it('truncates long excerpts', () => {
    expect(makeExcerpt('x'.repeat(500))).toHaveLength(198)
  })
  it('slugifies latin titles and falls back for Chinese-only titles', () => {
    expect(slugify('Hello World!', 'abc123')).toBe('hello-world')
    expect(slugify('中文摘要', 'abc123')).toBe('abc123')
    // Regression (Dec 28, 2026): dashes separating CJK words became leading
    // dashes once the CJK was stripped — "--anthropic" instead of "anthropic".
    expect(slugify('黄仁勋开始反击，马斯克亮出秘密武器，Anthropic最担心的事发生了！', 'abc123')).toBe('anthropic')
    expect(slugify('--Already--Dashed--', 'abc123')).toBe('already-dashed')
  })

  it('truncates long slugs at a word boundary, never mid-word', () => {
    // The old hard 60-char cut split "weapon" into "...-secret-we".
    expect(
      slugify('Huang Renxun started to fight back, Musk showed his secret weapon!', 'abc123'),
    ).toBe('huang-renxun-started-to-fight-back-musk-showed-his-secret')
    // A slug that already fits the cap is untouched.
    expect(slugify('Hello World!', 'abc123')).toBe('hello-world')
    // A single word longer than the cap keeps the hard cut: no boundary to use.
    expect(slugify('a'.repeat(70), 'abc123')).toBe('a'.repeat(60))
    // A cut landing exactly on a dash keeps the full 60-char prefix.
    expect(slugify(`${'a'.repeat(60)}-tail`, 'abc123')).toBe('a'.repeat(60))
  })
  it('validates slugs', () => {
    expect(isValidSlug('anthropic')).toBe(true)
    expect(isValidSlug('hello-world-2')).toBe(true)
    expect(isValidSlug('--anthropic')).toBe(false)
    expect(isValidSlug('anthropic-')).toBe(false)
    expect(isValidSlug('Hello')).toBe(false)
    expect(isValidSlug('')).toBe(false)
  })
})
