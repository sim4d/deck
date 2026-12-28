import { authenticate, isOwner } from '../auth/index.js'
import { clearSessionCookie, createSession, readSessionCookie, revokeSession, sessionCookie, verifyOwnerPassword } from '../auth/session.js'
import { err, json, type DeckEnv } from '../d1.js'

export async function handleAuth(request: Request, env: DeckEnv, pathname: string): Promise<Response> {
  if (pathname === '/api/auth/login' && request.method === 'POST') {
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return err(400, 'invalid JSON body')
    }
    const password = (body as Record<string, unknown>)?.password
    if (typeof password !== 'string' || !(await verifyOwnerPassword(env, password))) {
      // Same response whether the secret is unset or the password is wrong:
      // no oracle for "is this deck configured yet".
      return err(401, 'invalid password')
    }
    const { token, expiresAt } = await createSession(env)
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(token, expiresAt) })
  }
  if (pathname === '/api/auth/me' && request.method === 'GET') {
    const auth = await authenticate(request, env)
    return json({ authenticated: !!auth, owner: isOwner(auth) })
  }
  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    await revokeSession(env, readSessionCookie(request))
    return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() })
  }
  return err(404, 'not found')
}
