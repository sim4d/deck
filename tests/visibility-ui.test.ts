import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// There is no DOM render harness in this repo (vitest runs in node), so these
// tests assert the SPA source and stylesheet markers for the visibility
// framing; the built bundle is checked by the build gate and visually in the
// browser afterwards.
const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/app/index.css', import.meta.url), 'utf8')

function articleBlock(marker: string): string {
  const start = app.indexOf(marker)
  expect(start).toBeGreaterThan(-1)
  const articleStart = app.lastIndexOf('<article', start)
  const articleEnd = app.indexOf('</article>', start)
  expect(articleStart).toBeGreaterThan(-1)
  expect(articleEnd).toBeGreaterThan(start)
  return app.slice(articleStart, articleEnd)
}

describe('visibility frame colors and chips', () => {
  it('defines the public/private tile frames and the private light-red chip', () => {
    expect(css).toMatch(/\.tile--public\s*\{\s*border-color:\s*#a8c5ab;\s*\}/)
    expect(css).toMatch(/\.tile--public:hover\s*\{\s*border-color:\s*#8fb495;\s*\}/)
    expect(css).toMatch(/\.tile--private\s*\{\s*border-color:\s*var\(--outline\);\s*\}/)
    expect(css).toMatch(/\.tile--private:hover\s*\{\s*border-color:\s*var\(--outline\);\s*\}/)
    expect(css).toMatch(/\.visibility-chip\s*\{[^}]*padding:\s*\.15rem \.5rem;[^}]*border-radius:\s*999px;[^}]*font-size:\s*\.65rem;[^}]*font-weight:\s*700;[^}]*letter-spacing:\s*\.12em;[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/s)
    expect(css).toMatch(/\.visibility-chip--private\s*\{[^}]*background:\s*#fdecea;[^}]*color:\s*var\(--error\);[^}]*border:\s*1px solid #f5c6cb;/s)
    expect(css).not.toContain('.visibility-chip--public')
  })

  it('owner tile uses the post visibility for the frame and only chips private posts', () => {
    const tile = articleBlock('tile tile--${p.visibility} cursor-pointer p-4')
    expect(tile).toContain('className={`tile tile--${p.visibility} cursor-pointer p-4`}')
    expect(tile).toContain("{p.visibility === 'private' && (")
    expect(tile).toContain('visibility-chip visibility-chip--private">PRIVATE</span>')
    expect(tile).toContain('justify-between gap-2')
    expect(tile).not.toContain('visibility-chip--${p.visibility}')
    expect(tile).not.toContain('p.visibility.toUpperCase()')
  })

  it('public home tile always carries the public frame and no chip', () => {
    const tile = articleBlock('className="tile tile--public cursor-pointer p-4"')
    expect(tile).toContain('className="tile tile--public cursor-pointer p-4"')
    expect(tile).not.toContain('visibility-chip')
    expect(tile).not.toContain('>PUBLIC</span>')
    expect(tile).not.toContain('justify-between gap-2')
    expect(tile).toMatch(/<p style=\{\{ color: 'var\(--signal-text\)', fontSize: '\.75rem', letterSpacing: '\.15em' \}\}>/)
  })

  it('post page banner only chips private posts next to the title', () => {
    expect(app).toContain("{post.visibility === 'private' && (")
    expect(app).toContain('visibility-chip visibility-chip--private" style={{ marginTop: \'.4rem\' }}>PRIVATE</span>')
    expect(app).not.toContain('visibility-chip--${post.visibility}')
    expect(app).not.toContain('post.visibility.toUpperCase()')
  })

  it('renders no PUBLIC chip anywhere', () => {
    expect(app).not.toContain('visibility-chip--public')
    expect(app).not.toMatch(/>\s*PUBLIC\s*<\/span>/)
  })
})
