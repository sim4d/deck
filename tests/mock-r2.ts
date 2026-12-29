/** Tiny in-memory R2 stand-in for tests. Stores bytes + content-type under
 * the exact keys the Worker puts, and serves them through get(). */
import type { R2Bucket, R2ObjectBody, R2PutOptions } from '../src/worker/d1.js'

export interface StoredObject {
  bytes: Uint8Array
  contentType?: string
}

export class MockR2 implements R2Bucket {
  objects = new Map<string, StoredObject>()
  /** Every key passed to delete(), in call order. */
  deleteCalls: string[] = []
  /** Keys whose delete() should throw, to exercise error handling. */
  failDeleteKeys = new Set<string>()

  async put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string,
    options?: R2PutOptions,
  ): Promise<unknown> {
    let bytes: Uint8Array
    if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value)
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value.slice(0))
    } else {
      bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
    }
    this.objects.set(key, { bytes, contentType: options?.httpMetadata?.contentType })
    return { key }
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const obj = this.objects.get(key)
    if (!obj) return null
    const bytes = obj.bytes
    return {
      httpMetadata: obj.contentType ? { contentType: obj.contentType } : undefined,
      async arrayBuffer(): Promise<ArrayBuffer> {
        return new Uint8Array(bytes).buffer
      },
    }
  }

  async delete(key: string): Promise<void> {
    this.deleteCalls.push(key)
    if (this.failDeleteKeys.has(key)) throw new Error(`mock R2 delete failed for ${key}`)
    this.objects.delete(key)
  }
}
