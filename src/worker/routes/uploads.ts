import { can, type Auth } from '../auth/index.js'
import { err, json, type DeckEnv } from '../d1.js'
import { decodeBase64Image, mimeFromFilename, storeImage } from '../images.js'

/** POST /api/v1/uploads — store a picture in R2 and return its public URL.
 * Accepts multipart/form-data (`file`) or JSON (`image_base64`, optional
 * `mime` / `filename`). Needs owner session or a PAT with posts:write. */
export async function handleUploads(request: Request, env: DeckEnv, auth: Auth | null): Promise<Response> {
  if (!auth) return err(401, 'unauthorized')
  if (!can(auth, 'posts:write')) return err(403, 'posts:write scope required')
  if (request.method !== 'POST') return err(405, 'method not allowed')
  const origin = new URL(request.url).origin
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase()

  if (contentType.includes('multipart/form-data')) {
    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return err(400, 'invalid multipart form body')
    }
    const file = form.get('file')
    if (!file || typeof file === 'string') return err(400, 'file field is required')
    const mime = file.type || mimeFromFilename(file.name)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const result = await storeImage(env, bytes, mime, origin)
    return result.ok ? json({ url: result.url, key: result.key }, 201) : err(result.status, result.error)
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return err(400, 'invalid JSON body')
  }
  if (!body || typeof body.image_base64 !== 'string' || !body.image_base64) return err(400, 'image_base64 is required')
  const bytes = decodeBase64Image(body.image_base64)
  if (!bytes) return err(400, 'invalid image_base64')
  const mime = typeof body.mime === 'string' && body.mime
    ? body.mime
    : typeof body.filename === 'string' ? mimeFromFilename(body.filename) : ''
  const result = await storeImage(env, bytes, mime, origin)
  return result.ok ? json({ url: result.url, key: result.key }, 201) : err(result.status, result.error)
}

/** GET /img/<key> — serve a stored picture from R2. No auth: the key is a
 * random uuid; post visibility is enforced at the post level. */
export async function handleImage(request: Request, env: DeckEnv, pathname: string): Promise<Response> {
  if (request.method !== 'GET') return err(405, 'method not allowed')
  let key: string
  try {
    key = decodeURIComponent(pathname.slice('/img/'.length))
  } catch {
    return err(404, 'not found')
  }
  if (!key || !env.IMAGES) return err(404, 'not found')
  const object = await env.IMAGES.get(key)
  if (!object) return err(404, 'not found')
  const bytes = await object.arrayBuffer()
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': object.httpMetadata?.contentType || 'application/octet-stream',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  })
}
