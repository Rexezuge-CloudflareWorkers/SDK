import { describe, expect, it, vi } from 'vitest';
import { NotFoundError } from '@rexezuge/errors';
import { createApiClient } from './api.ts';
import type { FetchFn } from './api.ts';
import { createBookmarkStore, D1_BOOKMARK_HEADER } from './bookmarks.ts';

/**
A fetch that answers each call with the next bookmark (or none), recording what was sent.
*/
function serverWith(bookmarks: readonly (string | null)[], status = 200): { fetchFn: FetchFn; sent: (string | null)[] } {
  const sent: (string | null)[] = [];
  let call = 0;
  const fetchFn = vi.fn<FetchFn>(async (_url, init) => {
    sent.push(new Headers(init?.headers).get(D1_BOOKMARK_HEADER));
    const bookmark = bookmarks[call++] ?? null;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (bookmark !== null) headers[D1_BOOKMARK_HEADER] = bookmark;
    return Response.json({ ok: true }, { status, headers });
  });
  return { fetchFn, sent };
}

describe('createApiClient D1 bookmarks', () => {
  it('sends nothing until the server sends one, then echoes it', async () => {
    const { fetchFn, sent } = serverWith(['00000001-a', null, null]);
    const client = createApiClient(fetchFn);
    await client.get('/user/a');
    await client.get('/user/b');
    await client.get('/user/c');
    expect(sent).toEqual([null, '00000001-a', '00000001-a']);
  });

  it('never sends a header against a server that does not use sessions', async () => {
    const { fetchFn, sent } = serverWith([null, null]);
    const client = createApiClient(fetchFn);
    await client.get('/a');
    await client.post('/b', {});
    expect(sent).toEqual([null, null]);
  });

  it('keeps the newest bookmark: a slow, older response cannot move the session back', async () => {
    const { fetchFn, sent } = serverWith(['00000005-b', '00000003-a', '  ', null]);
    const client = createApiClient(fetchFn);
    await client.get('/1');
    await client.get('/2');
    await client.get('/3');
    await client.get('/4');
    expect(sent.at(-1)).toBe('00000005-b');
  });

  it('stores a bookmark from an error response too', async () => {
    const { fetchFn, sent } = serverWith(['00000009-z', null], 404);
    const client = createApiClient(fetchFn);
    await expect(client.get('/missing')).rejects.toBeInstanceOf(NotFoundError);
    await expect(client.get('/missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(sent).toEqual([null, '00000009-z']);
  });

  it('leaves an explicit per-request header alone', async () => {
    const { fetchFn, sent } = serverWith(['00000001-a', null]);
    const client = createApiClient(fetchFn);
    await client.get('/a');
    await client.request('/b', { headers: { [D1_BOOKMARK_HEADER]: 'pinned' } });
    expect(sent.at(-1)).toBe('pinned');
  });

  it('is per client by default, shared through a store, and off with false', async () => {
    const first = serverWith(['00000001-a', null]);
    const a = createApiClient(first.fetchFn);
    const b = createApiClient(first.fetchFn);
    await a.get('/x');
    await b.get('/y');
    expect(first.sent).toEqual([null, null]);

    const shared = createBookmarkStore();
    const second = serverWith(['00000002-b', null]);
    await createApiClient(second.fetchFn, { bookmarks: shared }).get('/x');
    await createApiClient(second.fetchFn, { bookmarks: shared }).get('/y');
    expect(second.sent).toEqual([null, '00000002-b']);
    expect(shared.get()).toBe('00000002-b');

    const third = serverWith(['00000003-c', null]);
    const off = createApiClient(third.fetchFn, { bookmarks: false });
    await off.get('/x');
    await off.get('/y');
    expect(third.sent).toEqual([null, null]);

    const fourth = serverWith([null]);
    await createApiClient(fourth.fetchFn, { bookmarks: true }).get('/x');
    expect(fourth.sent).toEqual([null]);
  });

  it('seeds a store and trims what it is offered', () => {
    const store = createBookmarkStore('00000004-d');
    store.set(' 00000006-f ');
    expect(store.get()).toBe('00000006-f');
    store.set('');
    expect(store.get()).toBe('00000006-f');
  });
});
