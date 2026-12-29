import { newId } from './crypto.js'
import type { DeckEnv } from './d1.js'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}

export type StoreImageResult =
  | { ok: true; url: string; key: string }
  | { ok: false; status: number; error: string }

/** Infer an image mime from a filename extension, for callers that omit mime. */
export function mimeFromFilename(filename: string): string {
  const lower = filename.trim().toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot < 0) return ''
  switch (lower.slice(dot + 1)) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    case 'gif':
      return 'image/gif'
    case 'avif':
      return 'image/avif'
    default:
      return ''
  }
}

/** Decode base64 (a raw payload or a data: URL) to bytes; null when invalid. */
export function decodeBase64Image(input: string): Uint8Array | null {
  try {
    const cleaned = input.trim().replace(/^data:[^,]*;base64,/i, '')
    if (!cleaned) return null
    const binary = atob(cleaned)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** Validate an image and store it in R2 under a random key. Shared by the
 * REST upload endpoint and the MCP tools. Returns an error object instead
 * of throwing; `status` is 400 for bad input and 503 when R2 is unbound. */
export async function storeImage(
  env: DeckEnv,
  bytes: Uint8Array | ArrayBuffer,
  mime: string,
  origin: string,
): Promise<StoreImageResult> {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const contentType = mime.split(';')[0]!.trim().toLowerCase()
  const ext = MIME_EXT[contentType]
  if (!ext) {
    return { ok: false, status: 400, error: 'unsupported image type — use JPEG, PNG, WebP, GIF or AVIF' }
  }
  if (data.byteLength === 0) return { ok: false, status: 400, error: 'image is empty' }
  if (data.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, status: 400, error: 'image is too large — maximum size is 10 MB' }
  }
  if (!env.IMAGES) {
    return {
      ok: false,
      status: 503,
      error: 'image upload needs the R2 bucket deck-images — create it in the Cloudflare dashboard and redeploy',
    }
  }
  const key = `img/${newId()}.${ext}`
  try {
    await env.IMAGES.put(key, data, { httpMetadata: { contentType } })
  } catch (e) {
    return { ok: false, status: 500, error: e instanceof Error ? `failed to store image: ${e.message}` : 'failed to store image' }
  }
  return { ok: true, url: `${origin}/img/${key}`, key }
}

/** Extract the R2 key from a deck-hosted cover URL (`${origin}/img/<key>`).
 * Returns null for empty, external, or malformed URLs so we never delete an
 * object we do not own. */
export function coverKeyFromUrl(coverUrl: string, origin: string): string | null {
  const prefix = `${origin}/img/`
  if (!coverUrl || !coverUrl.startsWith(prefix)) return null
  const key = coverUrl.slice(prefix.length)
  return key ? key : null
}

/** Delete a post's cover image from R2 when it is deck-hosted. Returns false
 * when there is no owned key or no R2 binding; R2 errors propagate so the
 * caller can handle them per post. */
export async function deleteImage(env: DeckEnv, coverUrl: string, origin: string): Promise<boolean> {
  const key = coverKeyFromUrl(coverUrl, origin)
  if (!key || !env.IMAGES) return false
  await env.IMAGES.delete(key)
  return true
}
