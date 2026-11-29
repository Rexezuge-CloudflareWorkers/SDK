/**
 * The D1 Sessions bookmark middleware.
 *
 * Converged from the `onRequest` blocks in Mail-Otter, Mail-Bee, Mail-Meow,
 * AWS-AccessBridge and CalDAV-Bridge that open a session from `x-d1-bookmark`,
 * hand the app a copied `env`, and stamp the latest bookmark on the way out.
 *
 * `@rexezuge/d1` owns the primitives (`readBookmark` / `openSession` /
 * `withBookmark`); `http` may not depend on `d1`, so they come in through a
 * structural port. The d1 module itself satisfies it:
 *
 * ```ts
 * import { openSession, readBookmark, withBookmark } from '@rexezuge/d1';
 * createApiApp({ d1: { binding: 'DB', bookmarks: { openSession, readBookmark, withBookmark } } });
 * ```
 */
import type { MiddlewareHandler } from 'hono';

/**
A session, structurally: a real `D1DatabaseSession` satisfies it.
*/
interface BookmarkSession {
  getBookmark(): string | null;
}

/**
A binding that opens sessions: a real `D1Database` satisfies it.
*/
interface BookmarkSource {
  withSession(constraintOrBookmark?: string): BookmarkSession;
}

/**
The three `@rexezuge/d1` primitives, as the middleware calls them.
*/
interface BookmarkPort {
  readBookmark(request: Request): string | null;
  openSession(db: BookmarkSource, bookmark: string | null): BookmarkSession;
  withBookmark(response: Response, session: BookmarkSession): Response;
}

interface D1BookmarkOptions {
  /**
  The `env` key of the D1 binding the app reads (`'DB'`).
  */
  binding: string;
  bookmarks: BookmarkPort;
  /**
  Where a session is opened. Defaults to every path (`['*']`).
  */
  paths?: readonly string[];
}

function isBookmarkSource(value: unknown): value is BookmarkSource {
  return typeof value === 'object' && value !== null && typeof (value as { withSession?: unknown }).withSession === 'function';
}

/**
 * Replace `env[binding]` with a session for the rest of the chain, then stamp
 * its bookmark on the response. The incoming `env` object is never mutated:
 * Workers reuse it across requests, so writing the session into it would hand
 * one request's session to the next.
 *
 * A missing or session-less binding is a **configuration** error and fails the
 * request (a masked 500) rather than silently serving without consistency.
 */
function d1Bookmarks<E extends object>(options: D1BookmarkOptions): MiddlewareHandler<{ Bindings: E }> {
  return async (c, next): Promise<void> => {
    const db = (c.env as Record<string, unknown>)[options.binding];
    if (!isBookmarkSource(db)) {
      throw new TypeError(`createApiApp: env.${options.binding} is not a D1 binding with withSession().`);
    }
    const session = options.bookmarks.openSession(db, options.bookmarks.readBookmark(c.req.raw));
    c.env = { ...c.env, [options.binding]: session };
    await next();
    const stamped = options.bookmarks.withBookmark(c.res, session);
    if (stamped !== c.res) c.res = stamped;
  };
}

export { d1Bookmarks };
export type { BookmarkPort, BookmarkSession, BookmarkSource, D1BookmarkOptions };
