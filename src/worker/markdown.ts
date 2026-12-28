/** Re-export: the renderer lives in src/shared/markdown.ts so the Worker
 * (public share page) and the SPA (owner post-detail view) render a summary
 * with exactly the same sanitiser. */
export { escapeHtml, renderMarkdown } from '../shared/markdown.js'
