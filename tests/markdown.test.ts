import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/worker/markdown.js'

describe('renderMarkdown (public share page)', () => {
  it('renders headings, bold and lists', () => {
    const html = renderMarkdown('# 标题\n\n**加粗**文字\n\n- 一\n- 二')
    expect(html).toContain('<h1>标题</h1>')
    expect(html).toContain('<strong>加粗</strong>')
    expect(html).toContain('<li>一</li>')
  })
  it('escapes raw HTML — a stored summary can never inject script', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;script&gt;')
  })
  it('only allows http(s) links', () => {
    const html = renderMarkdown('[click](javascript:alert(1)) and [ok](https://example.com)')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('href="https://example.com"')
  })
  it('renders fenced code blocks escaped', () => {
    const html = renderMarkdown('```\n<a>&b\n```')
    expect(html).toContain('<pre><code>')
    expect(html).toContain('&lt;a&gt;&amp;b')
  })
})
