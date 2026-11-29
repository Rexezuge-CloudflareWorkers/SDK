import { describe, expect, it } from 'vitest';
import { KvCache } from '@rexezuge/runtime';
import { FixedClock } from './clock.ts';
import { createMemoryKv } from './kv.ts';

describe('createMemoryKv', () => {
  it('stores and reads text, json and bytes', async () => {
    const kv = createMemoryKv();
    await kv.put('t', 'hello');
    await kv.put('j', JSON.stringify({ a: 1 }));
    await kv.put('b', new TextEncoder().encode('bytes').buffer);
    expect(await kv.get('t')).toBe('hello');
    expect(await kv.get('j', 'json')).toEqual({ a: 1 });
    expect(await kv.get('j', { type: 'json' })).toEqual({ a: 1 });
    expect(new TextDecoder().decode((await kv.get('b', 'arrayBuffer')) as ArrayBuffer)).toBe('bytes');
    expect(new TextDecoder().decode((await kv.get('t', 'arrayBuffer')) as ArrayBuffer)).toBe('hello');
    expect(await kv.get('b')).toBe('bytes');
    expect(await kv.get('missing')).toBeNull();
    expect(await kv.get('missing', 'json')).toBeNull();
  });

  it('returns metadata and deletes', async () => {
    const kv = createMemoryKv();
    await kv.put('k', 'v', { metadata: { etag: 'e' } });
    expect(await kv.getWithMetadata('k')).toEqual({ value: 'v', metadata: { etag: 'e' } });
    expect(await kv.getWithMetadata('none')).toEqual({ value: null, metadata: null });
    await kv.delete('k');
    expect(await kv.get('k')).toBeNull();
  });

  it('expires entries against the injected clock, by ttl and by absolute time', async () => {
    const clock = new FixedClock(1_000_000);
    const kv = createMemoryKv({ now: () => clock.now() });
    await kv.put('ttl', 'x', { expirationTtl: 60 });
    await kv.put('abs', 'y', { expiration: 1000 + 30 });
    await kv.put('forever', 'z');
    clock.advanceByMs(29_000);
    expect(await kv.get('ttl')).toBe('x');
    expect(await kv.get('abs')).toBe('y');
    clock.advanceByMs(2000);
    expect(await kv.get('abs')).toBeNull();
    clock.advanceByMs(60_000);
    expect(await kv.get('ttl')).toBeNull();
    expect(kv.keys()).toEqual(['forever']);
  });

  it('lists by prefix with cursor paging, expiry and metadata', async () => {
    const kv = createMemoryKv();
    for (const key of ['a:1', 'a:2', 'a:3', 'b:1']) await kv.put(key, key);
    await kv.put('a:4', 'x', { expirationTtl: 100, metadata: { m: 1 } });
    const first = await kv.list({ prefix: 'a:', limit: 2 });
    expect(first.keys.map((key) => key.name)).toEqual(['a:1', 'a:2']);
    expect(first.list_complete).toBe(false);
    const second = await kv.list({ prefix: 'a:', limit: 2, cursor: first.cursor as string });
    expect(second.keys.map((key) => key.name)).toEqual(['a:3', 'a:4']);
    expect(second.keys[1]).toMatchObject({ metadata: { m: 1 }, expiration: expect.any(Number) as number });
    expect(second.list_complete).toBe(true);
    expect((await kv.list()).keys).toHaveLength(5);
    kv.clear();
    expect(kv.keys()).toEqual([]);
    expect(kv.asKv<{ get: unknown }>().get).toBeTypeOf('function');
  });

  it('backs a KvCache', async () => {
    const kv = createMemoryKv();
    const cache = new KvCache(kv);
    expect(cache.available).toBe(true);
  });
});
