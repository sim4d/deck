import { slugify } from '../shared/validation.js'
import type { AiBinding } from './d1.js'

/**
 * Translate a post title to English for slug generation ONLY — the stored
 * title is never changed. Used when a title is not in English, so the URL
 * slug reads in English instead of falling back to the few latin words in
 * the title (or an id suffix for Chinese-only titles).
 *
 * Runs on Cloudflare Workers AI (`@cf/meta/m2m100-1.2b`, Meta's
 * many-to-many translation model) through the Worker's own `AI` binding —
 * no third-party API, no key, no shared-IP quota. The free allocation is
 * 10,000 Neurons/day per account (resets 00:00 UTC; on the free plan
 * requests just fail past it, never bill), and a ~30-token title costs
 * about 1 Neuron — thousands of translations a day, far above the deck's
 * few-posts-a-week volume. Any failure — no binding, unknown script,
 * model error — returns null and the caller falls back to slugifying the
 * original title.
 */
const MODEL = '@cf/meta/m2m100-1.2b'

/** Detect the title's dominant script → the m2m100 source-language name. */
export function detectSourceLang(title: string): string | null {
  // Kana first: Japanese mixes kanji with hiragana/katakana, and kanji alone
  // sits in the same Han range as Chinese, so kana is the reliable signal.
  if (/[\u3040-\u30FF]/.test(title)) return 'japanese'
  if (/[\u4E00-\u9FFF]/.test(title)) return 'chinese'
  if (/[\uAC00-\uD7AF]/.test(title)) return 'korean'
  if (/[\u0400-\u04FF]/.test(title)) return 'russian'
  if (/[\u0600-\u06FF]/.test(title)) return 'arabic'
  if (/[\u0590-\u05FF]/.test(title)) return 'hebrew'
  if (/[\u0370-\u03FF]/.test(title)) return 'greek'
  if (/[\u0E00-\u0E7F]/.test(title)) return 'thai'
  if (/[\u0900-\u097F]/.test(title)) return 'hindi'
  return null
}

export async function translateToEnglish(text: string, ai?: AiBinding | null): Promise<string | null> {
  const source_lang = detectSourceLang(text)
  if (!ai || !source_lang) return null
  try {
    const res = (await ai.run(MODEL, { text, source_lang, target_lang: 'english' })) as {
      translated_text?: unknown
    } | null
    const out = res?.translated_text
    return typeof out === 'string' && out.trim() ? out.trim() : null
  } catch {
    return null
  }
}

/** True when the title contains non-ASCII characters, i.e. slugify alone would lose most of it. */
export function needsTranslation(title: string): boolean {
  return /[^\x00-\x7F]/.test(title)
}

/**
 * Build the URL slug for a new post: non-English titles are translated to
 * English first (slug only), then slugified. Falls back to slugifying the
 * original title when translation fails or yields nothing ascii, and to the
 * id suffix when even that is empty.
 */
export async function makeSlug(title: string, fallback: string, ai?: AiBinding | null): Promise<string> {
  if (needsTranslation(title)) {
    const english = await translateToEnglish(title, ai)
    if (english) {
      const slug = slugify(english, '')
      if (slug) return slug
    }
  }
  return slugify(title, fallback)
}
