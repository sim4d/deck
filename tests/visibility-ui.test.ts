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
  it('defines the public/private tile frames and the shared chip styles', () => {
    expect(css).toMatch(/\.tile--public\s*\{\s*border-color:\s*#a8c5ab;\s*\}/)
    expect(css).toMatch(/\.tile--public:hover\s*\{\s*border-color:\s*#8fb495;\s*\}/)
    expect(css).toMatch(/\.tile--private\s*\{\s*border-color:\s*var\(--outline\);\s*\}/)
    expect(css).toMatch(/\.tile--private:hover\s*\{\s*border-color:\s*var\(--outline\);\s*\}/)
    expect(css).toMatch(/\.visibility-chip\s*\{[^}]*padding:\s*\.15rem \.5rem;[^}]*border-radius:\s*999px;[^}]*font-size:\s*\.65rem;[^}]*font-weight:\s*700;[^}]*letter-spacing:\s*\.12em;[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/s)
    expect(css).toMatch(/\.visibility-chip--public\s*\{[^}]*background:\s*#eef5ee;[^}]*color:\s*#4a7a52;[^}]*border:\s*1px solid #c8dcc9;/s)
    expect(css).toMatch(/\.visibility-chip--private\s*\{[^}]*background:\s*#f3f3f3;[^}]*color:\s*#757575;[^}]*border:\s*1px solid #e3e3e3;/s)
  })

  it('owner tile uses the post visibility for both the frame and the chip', () => {
    const tile = articleBlock('tile tile--${p.visibility} cursor-pointer p-4')
    expect(tile).toContain('className={`tile tile--${p.visibility} cursor-pointer p-4`}')
    expect(tile).toContain('visibility-chip visibility-chip--${p.visibility}')
    expect(tile).toContain('{p.visibility.toUpperCase()}')
    expect(tile).toContain('justify-between gap-2')
  })

  it('public home tile always carries the public frame and PUBLIC chip', () => {
    const tile = articleBlock('className="tile tile--public cursor-pointer p-4"')
    expect(tile).toContain('className="tile tile--public cursor-pointer p-4"')
    expect(tile).toContain('className="visibility-chip visibility-chip--public">PUBLIC</span>')
    expect(tile).toContain('justify-between gap-2')
  })

  it('post page banner shows the post visibility chip next to the title', () => {
    expect(app).toContain('visibility-chip visibility-chip--${post.visibility}')
    expect(app).toContain('{post.visibility.toUpperCase()}')
  })
})
