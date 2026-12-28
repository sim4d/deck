import { describe, expect, it, vi } from 'vitest'
import type { DeckEnv } from '../src/worker/d1.js'
import { MockD1 } from './mock-d1.js'

const TABLES = ['posts', 'api_keys', 'shares', 'sessions']

function envWith(db: MockD1): DeckEnv {
  return { DB: db, ASSETS: {} as DeckEnv['ASSETS'] }
}

/** A D1 whose exec always fails, for the failure-handling tests. */
class FailingD1 extends MockD1 {
  override async exec(_sql: string): Promise<{ count: number; duration: number }> {
    this.execCalls++
    throw new Error('D1_EXEC_ERROR: incomplete input: SQLITE_ERROR')
  }
}

async function freshEnsureSchema() {
  vi.resetModules()
  const mod = await import('../src/worker/schema.js')
  return mod.ensureSchema
}

describe('ensureSchema', () => {
  it('creates the full schema with one exec call', async () => {
    const ensureSchema = await freshEnsureSchema()
    const db = new MockD1()
    await ensureSchema(envWith(db))

    expect(db.execCalls).toBe(1)
    for (const table of TABLES) {
      expect(db.lastExecSql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
    }
    expect(db.lastExecSql).toContain('CREATE INDEX IF NOT EXISTS posts_slug')
    expect(db.lastExecSql).toContain('CREATE INDEX IF NOT EXISTS shares_token')
  })

  it('passes only SQL statements to exec — no comment lines (D1 rejects them)', async () => {
    // Regression: a leading `--` comment in schema.sql made D1's exec fail
    // the whole batch with "incomplete input: SQLITE_ERROR", which 1101'd
    // every route. The exec'd SQL must start with a statement, not a comment.
    const ensureSchema = await freshEnsureSchema()
    const db = new MockD1()
    await ensureSchema(envWith(db))

    expect(db.lastExecSql.trimStart().startsWith('CREATE TABLE')).toBe(true)
    expect(db.lastExecSql).not.toMatch(/^\s*--/m)
  })

  it('has one statement per line (D1 exec splits the input by lines)', async () => {
    // Regression: after the `--` comments were removed, D1's exec failed on
    // the first line alone ("CREATE TABLE IF NOT EXISTS posts (") with
    // "incomplete input" — a multi-line statement is split apart. Every
    // non-empty line must be one complete statement ending in `;`.
    const ensureSchema = await freshEnsureSchema()
    const db = new MockD1()
    await ensureSchema(envWith(db))

    const lines = db.lastExecSql.split('\n').map((l) => l.trim()).filter(Boolean)
    expect(lines.length).toBe(10)
    for (const line of lines) {
      expect(line.endsWith(';')).toBe(true)
    }
  })

  it('is a no-op on a second call in the same isolate', async () => {
    const ensureSchema = await freshEnsureSchema()
    const db = new MockD1()
    const env = envWith(db)
    await ensureSchema(env)
    expect(db.execCalls).toBe(1)

    await ensureSchema(env)
    expect(db.execCalls).toBe(1)
  })

  it('does not throw when exec fails — the Worker keeps serving', async () => {
    // Regression: a failing exec used to throw out of fetch and 1101 every
    // route. Now it is caught, the flag stays unset, and the next request
    // retries the check.
    const ensureSchema = await freshEnsureSchema()
    const db = new FailingD1()
    const env = envWith(db)
    await expect(ensureSchema(env)).resolves.toBeUndefined()
    expect(db.execCalls).toBe(1)

    await ensureSchema(env)
    expect(db.execCalls).toBe(2)
  })
  it('does nothing without a DB binding', async () => {
    const ensureSchema = await freshEnsureSchema()
    await expect(ensureSchema({} as DeckEnv)).resolves.toBeUndefined()
  })
})
