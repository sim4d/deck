import { describe, expect, it } from 'vitest'
import { randomToken, sha256Hex, timingSafeEqualHex } from '../src/worker/crypto.js'

describe('crypto helpers', () => {
  it('sha256 matches the known vector', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
  it('timingSafeEqualHex is exact', () => {
    expect(timingSafeEqualHex('aabb', 'aabb')).toBe(true)
    expect(timingSafeEqualHex('aabb', 'aabc')).toBe(false)
    expect(timingSafeEqualHex('aabb', 'aab')).toBe(false)
  })
  it('randomToken is URL-safe, long, and unique', () => {
    const a = randomToken(32)
    const b = randomToken(32)
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(a.length).toBe(32)
    expect(a).not.toBe(b)
    expect(randomToken(24).length).toBe(24) // 192 bits, for share tokens
  })
})
