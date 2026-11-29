/**
 * D1 Sessions bookmark round-trip, framework-free.
 *
 * Converged from Mail-Meow's `backend-runtime/src/base/D1SessionEnv.ts` and the
 * `D1SessionUtil.ts` copies in AWS-AccessBridge, CalDAV-Bridge, Mail-Bee and
 * Mail-Otter, plus the header handling in each repo's API worker.
 *
 * A session makes one request's reads and writes consistent with each other: a
 * write followed by a read cannot observe a different replica. Across requests
 * that holds only if the client sends back the bookmark the previous response
 * carried — a new `env` arrives per request, and the bookmark is what carries
 * the session. Without the round-trip, a read after a write can silently miss
 * the write.
 *
 * ```ts
 * const session = openSession(env.DB, readBookmark(request));
 * const response = await app.fetch(request, { ...env, DB: session }, ctx);
 * return withBookmark(response, session);
 * ```
 *
 * `@rexezuge/http` owns the middleware form; these are the primitives, so a
 * worker without a web framework (a Durable Object, a cron task) gets them too.
 */

/**
The request and response header the bookmark travels in.
*/
const D1_BOOKMARK_HEADER = 'x-d1-bookmark';

/**
 * The session constraints the platform accepts in place of a bookmark.
 * `first-primary` (the default) is Cloudflare's recommendation for a read path
 * that must observe the latest write; `first-unconstrained` trades that for
 * the nearest replica.
 */
type D1SessionConstraint = 'first-primary' | 'first-unconstrained';

/**
A session, structurally: a real `D1DatabaseSession` satisfies it.
*/
interface D1SessionLike {
  getBookmark(): string | null;
}

/**
A binding that can open sessions: a real `D1Database` satisfies it.
*/
interface D1SessionSource<TSession> {
  withSession(constraintOrBookmark?: string): TSession;
}

/**
 * The trimmed bookmark a request carries, or `null` when it carries none (an
 * empty header is none).
 */
function readBookmark(request: Request): string | null {
  const value = request.headers.get(D1_BOOKMARK_HEADER)?.trim() ?? '';
  return value === '' ? null : value;
}

/**
 * Open a session that continues `bookmark`, or starts at `fallback` when there
 * is none.
 */
function openSession<TSession>(
  db: D1SessionSource<TSession>,
  bookmark: string | null,
  fallback: D1SessionConstraint = 'first-primary',
): TSession {
  return db.withSession(bookmark ?? fallback);
}

/**
 * Stamp the session's latest bookmark onto a response, and expose the header
 * to browsers (appending to any existing `Access-Control-Expose-Headers`).
 *
 * A response with immutable headers (one returned straight from `fetch`) is
 * copied rather than mutated, so this never throws on the response path. A
 * session with no bookmark yet leaves the bookmark header unset.
 */
function withBookmark(response: Response, session: D1SessionLike): Response {
  const bookmark = session.getBookmark();
  try {
    stamp(response.headers, bookmark);
    return response;
  } catch {
    const copy = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: new Headers(response.headers),
    });
    stamp(copy.headers, bookmark);
    return copy;
  }
}

function stamp(headers: Headers, bookmark: string | null): void {
  if (bookmark !== null && bookmark !== '') headers.set(D1_BOOKMARK_HEADER, bookmark);
  const exposed = headers.get('Access-Control-Expose-Headers');
  const list = (exposed ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  if (list.every((name) => name.toLowerCase() !== D1_BOOKMARK_HEADER)) list.push(D1_BOOKMARK_HEADER);
  headers.set('Access-Control-Expose-Headers', list.join(', '));
}

export { D1_BOOKMARK_HEADER, openSession, readBookmark, withBookmark };
export type { D1SessionConstraint, D1SessionLike, D1SessionSource };
