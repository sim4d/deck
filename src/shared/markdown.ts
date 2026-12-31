/** Minimal, safe Markdown rendering — shared by the Worker (public share
 * page) and the SPA (owner post-detail view), so a summary renders
 * identically in both places.
 * Rule: escape ALL HTML first, then apply formatting. Raw HTML in a
 * summary can never reach the page. Links are http(s) only. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function inline(text: string): string {
  let out = escapeHtml(text)
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/(^|[^*\w])\*([^*]+)\*/g, '$1<em>$2</em>')
  // Links: http(s) only. Any other scheme (javascript:, data:, …) renders
  // as its label alone — the URL never reaches an href, or the page at all.
  out = out.replace(/\[([^\]]+)\]\(([^\s)]+)\)/g, (_, label: string, href: string) => {
    if (!/^https?:\/\//.test(href)) return label
    const safe = href.replace(/"/g, '%22')
    return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${label}</a>`
  })
  return out
}

export function renderMarkdown(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let inCode = false
  let inList = false
  let para: string[] = []
  const flushPara = () => {
    if (para.length) {
      html.push(`<p>${para.map(inline).join(' ')}</p>`)
      para = []
    }
  }
  const closeList = () => {
    if (inList) {
      html.push('</ul>')
      inList = false
    }
  }
  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        html.push('</code></pre>')
        inCode = false
      } else {
        flushPara()
        closeList()
        html.push('<pre><code>')
        inCode = true
      }
      continue
    }
    if (inCode) {
      html.push(escapeHtml(line))
      continue
    }
    // Heading mapping: summaries never use # or ## for sections — they use
    // ### (the section marker) under the single post-title H1, so ### must
    // render as H2, and #### becomes H3 for subsections. ## is mapped to H2
    // as well; that overlap is deliberate (no stored summary uses ##).
    const heading = line.match(/^(#{1,4})\s+(.*)$/)
    if (heading) {
      flushPara()
      closeList()
      const level = heading[1]!.length
      const outLevel = level === 1 ? 1 : level <= 3 ? 2 : 3
      html.push(`<h${outLevel}>${inline(heading[2]!)}</h${outLevel}>`)
      continue
    }
    const item = line.match(/^[-*]\s+(.*)$/)
    if (item) {
      flushPara()
      if (!inList) {
        html.push('<ul>')
        inList = true
      }
      html.push(`<li>${inline(item[1]!)}</li>`)
      continue
    }
    if (line.trim() === '') {
      flushPara()
      closeList()
      continue
    }
    if (line.trim().startsWith('&gt;') || line.trim().startsWith('>')) {
      // '>' was escaped above only inside inline(); here the raw line still starts with '>'
      flushPara()
      closeList()
      html.push(`<blockquote>${inline(line.trim().slice(1).trim())}</blockquote>`)
      continue
    }
    para.push(line.trim())
  }
  flushPara()
  closeList()
  if (inCode) html.push('</code></pre>')
  return html.join('\n')
}
