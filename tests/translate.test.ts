import { describe, expect, it, vi } from 'vitest'
import { detectSourceLang, makeSlug, needsTranslation, translateToEnglish } from '../src/worker/translate.js'
import type { AiBinding } from '../src/worker/d1.js'

// Stub Workers AI binding returning a fixed translation.
function stubAi(translated: string): { ai: AiBinding; run: ReturnType<typeof vi.fn> } {
  const run = vi.fn(async () => ({ translated_text: translated }))
  return { ai: { run } as unknown as AiBinding, run }
}

describe('translateToEnglish', () => {
  it('calls the m2m100 model with the detected source language', async () => {
    const { ai, run } = stubAi('Huang Renxun fights back')
    expect(await translateToEnglish('黄仁勋开始反击', ai)).toBe('Huang Renxun fights back')
    expect(run).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledWith('@cf/meta/m2m100-1.2b', {
      text: '黄仁勋开始反击',
      source_lang: 'chinese',
      target_lang: 'english',
    })
  })
  it('returns null on model failure, a bad response, or no AI binding', async () => {
    const failing = { run: vi.fn(async () => { throw new Error('down') }) } as unknown as AiBinding
    expect(await translateToEnglish('你好', failing)).toBeNull()
    const bad = { run: vi.fn(async () => ({})) } as unknown as AiBinding
    expect(await translateToEnglish('你好', bad)).toBeNull()
    expect(await translateToEnglish('你好', undefined)).toBeNull()
    expect(await translateToEnglish('你好', null)).toBeNull()
  })
})

describe('detectSourceLang', () => {
  it('maps scripts to m2m100 language names', () => {
    expect(detectSourceLang('黄仁勋开始反击')).toBe('chinese')
    expect(detectSourceLang('こんにちは世界')).toBe('japanese')
    expect(detectSourceLang('안녕하세요')).toBe('korean')
    expect(detectSourceLang('Привет мир')).toBe('russian')
    expect(detectSourceLang('Hello World!')).toBeNull()
  })
})

describe('needsTranslation', () => {
  it('flags non-ASCII titles only', () => {
    expect(needsTranslation('Hello World!')).toBe(false)
    expect(needsTranslation('黄仁勋开始反击')).toBe(true)
    expect(needsTranslation('Anthropic最担心的事')).toBe(true)
  })
})

describe('makeSlug', () => {
  it('translates a non-English title and slugifies the English (slug only)', async () => {
    const { ai, run } = stubAi('Huang Renxun fights back')
    const slug = await makeSlug(
      '黄仁勋开始反击，马斯克亮出秘密武器，Anthropic最担心的事发生了！',
      'abc123',
      ai,
    )
    expect(slug).toBe('huang-renxun-fights-back')
    expect(run).toHaveBeenCalledOnce()
  })
  it('does not call the model for an English title', async () => {
    const { ai, run } = stubAi('xxx')
    expect(await makeSlug('Hello World!', 'abc123', ai)).toBe('hello-world')
    expect(run).not.toHaveBeenCalled()
  })
  it('falls back to the original title when translation fails', async () => {
    const failing = { run: vi.fn(async () => { throw new Error('down') }) } as unknown as AiBinding
    expect(
      await makeSlug('黄仁勋开始反击，马斯克亮出秘密武器，Anthropic最担心的事发生了！', 'abc123', failing),
    ).toBe('anthropic')
    expect(await makeSlug('中文摘要', 'abc123', failing)).toBe('abc123')
  })
})
