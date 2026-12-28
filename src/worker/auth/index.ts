import type { Scope } from '../../shared/types.js'
import type { DeckEnv } from '../d1.js'
import { hasScope, verifyPat, type PatInfo } from './pat.js'
import { readSessionCookie, verifySession } from './session.js'

export type Auth =
  | { kind: 'owner'; scopes: Scope[] }
  | { kind: 'pat'; info: PatInfo; scopes: Scope[] }

/** Authenticate a request: Bearer PAT first, owner session cookie second.
 * Returns null when neither is present/valid. */
export async function authenticate(request: Request, env: DeckEnv): Promise<Auth | null> {
  const authHeader = request.headers.get('Authorization') ?? ''
  if (authHeader.startsWith('Bearer ')) {
    const info = await verifyPat(env, authHeader.slice('Bearer '.length).trim())
    if (info) return { kind: 'pat', info, scopes: info.scopes }
    return null // a wrong Bearer key is not rescued by a cookie
  }
  if (await verifySession(env, readSessionCookie(request))) {
    return { kind: 'owner', scopes: ['posts:read', 'posts:write'] }
  }
  return null
}

export function can(auth: Auth | null, scope: Scope): boolean {
  if (!auth) return false
  if (auth.kind === 'owner') return true
  return hasScope(auth.info, scope)
}

export function isOwner(auth: Auth | null): boolean {
  return auth?.kind === 'owner'
}
