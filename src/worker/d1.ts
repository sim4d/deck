/** Minimal D1 typing so the Worker compiles without @cloudflare/workers-types.
 * At runtime Cloudflare provides the real D1Database with this shape. */
export interface D1Result<T> {
  results: T[]
  success: boolean
}
export interface D1PreparedStatement {
  bind(...args: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run(): Promise<{ success: boolean }>
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement
  exec(query: string): Promise<{ count: number; duration: number }>
}

/** Static-asset binding: the real Workers `Fetcher` type lives in
 * @cloudflare/workers-types, which this lean repo does not install.
 * This minimal shape is all the Worker uses. */
export interface AssetFetcher {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>
}

export interface DeckEnv {
  DB: D1Database
  ASSETS: AssetFetcher
  DECK_OWNER_PASSWORD?: string
  /** Workers AI binding (wrangler.jsonc `ai`); optional so tests and old
   * deploys without the binding keep working — slug translation falls back
   * when it is absent. */
  AI?: AiBinding
  /** R2 bucket binding (wrangler.jsonc `r2_buckets`); optional so tests and
   * deploys without a bucket keep working — picture upload returns a clear
   * error when it is absent. */
  IMAGES?: R2Bucket
}

/** Minimal R2 typing, matching the real binding for the methods the Worker
 * uses. The real types live in @cloudflare/workers-types, which this lean
 * repo does not install. */
export interface R2PutOptions {
  httpMetadata?: { contentType?: string }
}
export interface R2ObjectBody {
  arrayBuffer(): Promise<ArrayBuffer>
  httpMetadata?: { contentType?: string }
}
export interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string,
    options?: R2PutOptions,
  ): Promise<unknown>
  get(key: string): Promise<R2ObjectBody | null>
  delete(key: string): Promise<void>
}

/** Workers AI binding: the real `Ai` type lives in @cloudflare/workers-types,
 * which this lean repo does not install. This minimal shape is all the
 * Worker uses — env.AI.run(model, input) returns the model's output. */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders },
  })
}

export function err(status: number, error: string, extra?: Record<string, unknown>): Response {
  return json({ error, ...extra }, status)
}
