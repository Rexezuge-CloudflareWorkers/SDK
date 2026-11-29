/**
 * An in-memory KV namespace: `get` (text, json, arrayBuffer), `getWithMetadata`,
 * `put` with `expirationTtl` / `expiration` / `metadata`, `delete` and a
 * prefix-paged `list`. It satisfies `@rexezuge/runtime`'s `KvNamespaceLike`
 * structurally, so `new KvCache(createMemoryKv())` works as-is.
 *
 * Time is injected: pass `now` (milliseconds, e.g. `() => clock.now()`) and an
 * entry past its expiry reads as absent, so a TTL test advances the clock rather
 * than sleeping.
 */

export interface MemoryKvOptions {
  /**
  Epoch milliseconds; defaults to `Date.now`.
  */
  readonly now?: () => number;
}

export interface MemoryKvPutOptions {
  /**
  Seconds from now.
  */
  readonly expirationTtl?: number;
  /**
  Absolute epoch seconds.
  */
  readonly expiration?: number;
  readonly metadata?: unknown;
}

interface Entry {
  value: string | ArrayBuffer;
  expiresAtMs: number | null;
  metadata: unknown;
}

type KvType = 'text' | 'json' | 'arrayBuffer';

function asType(typeOrOptions: KvType | { type?: KvType } | undefined): KvType {
  if (typeof typeOrOptions === 'string') return typeOrOptions;
  return typeOrOptions?.type ?? 'text';
}

function decode(value: string | ArrayBuffer, type: KvType): unknown {
  if (type === 'arrayBuffer') return typeof value === 'string' ? new TextEncoder().encode(value).buffer : value.slice(0);
  const text = typeof value === 'string' ? value : new TextDecoder().decode(value);
  return type === 'json' ? JSON.parse(text) : text;
}

export class MemoryKv {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;

  constructor(options: MemoryKvOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  /**
  Live (unexpired) keys, sorted, for assertions.
  */
  keys(): string[] {
    return this.live().map(([key]) => key);
  }

  /**
  Drop everything.
  */
  clear(): void {
    this.entries.clear();
  }

  get(key: string): Promise<string | null>;
  get(key: string, type: 'text'): Promise<string | null>;
  get<T = unknown>(key: string, type: 'json' | { type: 'json' }): Promise<T | null>;
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  get(key: string, type?: KvType | { type?: KvType }): Promise<unknown> {
    const entry = this.read(key);
    return Promise.resolve(entry ? decode(entry.value, asType(type)) : null);
  }

  getWithMetadata<M = unknown>(key: string, type: 'arrayBuffer'): Promise<{ value: ArrayBuffer | null; metadata: M | null }>;
  getWithMetadata<M = unknown>(key: string, type?: 'text'): Promise<{ value: string | null; metadata: M | null }>;
  getWithMetadata<T = unknown, M = unknown>(key: string, type: 'json'): Promise<{ value: T | null; metadata: M | null }>;
  getWithMetadata(key: string, type?: KvType | { type?: KvType }): Promise<{ value: unknown; metadata: unknown }> {
    const entry = this.read(key);
    return Promise.resolve({ value: entry ? decode(entry.value, asType(type)) : null, metadata: entry?.metadata ?? null });
  }

  put(key: string, value: string | ArrayBuffer, options: MemoryKvPutOptions = {}): Promise<void> {
    let expiresAtMs: number | null = null;
    if (options.expirationTtl !== undefined) expiresAtMs = this.now() + options.expirationTtl * 1000;
    else if (options.expiration !== undefined) expiresAtMs = options.expiration * 1000;
    this.entries.set(key, { value, expiresAtMs, metadata: options.metadata ?? null });
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  list(options: { prefix?: string; limit?: number; cursor?: string } = {}): Promise<{
    keys: { name: string; expiration?: number; metadata?: unknown }[];
    list_complete: boolean;
    cursor?: string;
  }> {
    const prefix = options.prefix ?? '';
    const limit = options.limit ?? 1000;
    const start = options.cursor === undefined ? 0 : Number(options.cursor);
    const matching = this.live().filter(([key]) => key.startsWith(prefix));
    const page = matching.slice(start, start + limit);
    const complete = start + limit >= matching.length;
    return Promise.resolve({
      keys: page.map(([name, entry]) => ({
        name,
        ...(entry.expiresAtMs !== null && { expiration: Math.floor(entry.expiresAtMs / 1000) }),
        ...(entry.metadata !== null && { metadata: entry.metadata }),
      })),
      list_complete: complete,
      ...(!complete && { cursor: String(start + limit) }),
    });
  }

  /**
  Cast to the platform type: `kv.asKv<KVNamespace>()`.
  */
  asKv<T>(): T {
    return this as unknown as T;
  }

  private read(key: string): Entry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs !== null && entry.expiresAtMs <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  private live(): [string, Entry][] {
    return [...this.entries.keys()]
      .sort((a, b) => a.localeCompare(b))
      .flatMap((key) => {
        const entry = this.read(key);
        return entry ? [[key, entry] as [string, Entry]] : [];
      });
  }
}

/**
A fresh, empty KV namespace.
*/
export function createMemoryKv(options: MemoryKvOptions = {}): MemoryKv {
  return new MemoryKv(options);
}
