/**
 * D1 session bookmarks for `createApiClient`.
 *
 * ## The D1 session bookmark
 *
 * Converged from `lib/api.ts` in **CalDAV-Bridge**, **Mail-Meow** and
 * **Mail-Otter**, the three `apiFetch` copies that pinned a browser session to
 * one D1 replica. Each stored `x-d1-bookmark` from a response and sent it on the
 * next request, so a read after a write never lands on a replica that has not
 * seen the write yet. The kit's version:
 *
 * - **On by default, and safe that way.** The client only ever echoes a value
 *   the server sent. Against a Worker that does not use D1 sessions no header
 *   arrives, so none is ever sent. A cross-origin API must expose the header
 *   through CORS before the client can even read it, which is itself an opt-in.
 *   `bookmarks: false` turns it off.
 * - **Per client, not module state.** Mail-Otter needed a `resetD1Bookmark()`
 *   test seam because its bookmark leaked between tests. A store belongs to the
 *   client that made it. Pass one `createBookmarkStore()` to several clients to
 *   share a session.
 * - **The newest wins** (Mail-Otter's rule). A slow response carrying an older
 *   bookmark must not move the session backwards. Mail-Meow kept the last one it
 *   saw, which is exactly that bug. D1 bookmarks order lexically.
 * - An explicit per-request `x-d1-bookmark` header is left alone.
 * - The copies scoped it to `/user/*`. Here the scope is the client (its
 *   `baseUrl`). A client for a surface that must not carry it passes
 *   `bookmarks: false`.
 *
 */

/**
 * Where a client keeps its D1 session bookmark. `null` when it has none yet.
 * `set` is offered every bookmark a response carries and decides what to keep.
 */
interface BookmarkStore {
  get(): string | null;
  set(bookmark: string): void;
}

/**
The header a D1-session Worker reads and writes (`@rexezuge/d1`'s session helpers).
*/
const D1_BOOKMARK_HEADER = 'x-d1-bookmark';

/**
 * A bookmark store that keeps the **newest** bookmark it is offered, so a slow
 * response with an older one cannot move the session backwards.
 */
function createBookmarkStore(initial: string | null = null): BookmarkStore {
  let latest: string | null = initial;
  return {
    get: () => latest,
    set(bookmark) {
      const next = bookmark.trim();
      if (next !== '' && (latest === null || latest < next)) latest = next;
    },
  };
}

function resolveBookmarkStore(option: boolean | BookmarkStore | undefined): BookmarkStore | null {
  if (option === false) return null;
  if (option === undefined || option === true) return createBookmarkStore();
  return option;
}

export { createBookmarkStore, D1_BOOKMARK_HEADER, resolveBookmarkStore };
export type { BookmarkStore };
