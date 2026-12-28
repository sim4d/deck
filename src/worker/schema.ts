import schemaSql from './schema.sql?raw'
import type { DeckEnv } from './d1.js'

let ensured = false

/** Create the schema on first request in this isolate. Idempotent: every
 * statement in schema.sql uses IF NOT EXISTS, so it builds a fresh database
 * and is a no-op on one that already has the tables. No migration ledger —
 * a later schema change needs a manual step on existing databases. The flag
 * is set only on success, so a failed attempt is retried on the next
 * request. A failure is caught, not thrown: the tables usually already
 * exist, so routes can still serve, and without this one bad exec would
 * 1101 every route. NOTE: schema.sql must contain only SQL statements, one
 * per line — D1's exec rejects `--` comment lines and splits the input by
 * lines, so a multi-line statement fails the whole batch with
 * "incomplete input: SQLITE_ERROR". Keep the documentation in this
 * comment, not the .sql file. */
export async function ensureSchema(env: DeckEnv): Promise<void> {
  if (!env.DB || ensured) return
  try {
    await env.DB.exec(schemaSql)
    ensured = true
  } catch (e) {
    console.error('ensureSchema failed, continuing without it:', e)
  }
}
