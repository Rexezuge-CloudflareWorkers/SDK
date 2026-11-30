import { ServiceError } from '@rexezuge/errors';
import { HttpStatusError, MAX_ERROR_MESSAGE_LENGTH, serviceErrorFromResponse } from './apiErrors.ts';

import { buildQuery } from './apiQuery.ts';
import type { QueryParams } from './apiQuery.ts';
import { D1_BOOKMARK_HEADER, resolveBookmarkStore } from './bookmarks.ts';
import type { BookmarkStore } from './bookmarks.ts';

/**
 * The SPA's request path.
 *
 * ## Provenance
 *
 * `lib/api.ts` in **CalDAV-Bridge**, **Durable-DAV**, **Durable-DAV-Router**,
 * **Edge-Git**, **Edge-Sonic**, **Mail-Otter** and **AWS-AccessBridge** — seven
 * copies that all drift on the same three decisions, settled here as follows.
 *
 * **1. Error model.** Six of the seven define a private `BackendError`
 * (`{ message, errorType, status }`) and hand-roll the status→branch mapping at
 * every call site; AWS defines `ApiError` (`{ status, message }`) plus an
 * `ApiResult{ok,status,data,error}` shape that its own guide records as
 * abandoned — every admin tab bypassed it, which is how nine of its seventeen
 * functions ended up with no caller. The kit replaces both with the family
 * taxonomy: every rejection is a `ServiceError`, so `error.status`,
 * `error.type`, `error.retryable` and `instanceof ServiceError` are available
 * without a per-repo error class, and `ServiceError.from` covers the
 * transport-level failures the private classes swallowed.
 *
 * **2. Error body decoding.** Converged from the three variants that exist:
 *
 * - The **AWS envelope** `{ Exception: { Type, Message } }`, read first in all
 *   copies.
 * - The **legacy** `{ error, message }` shape, where Durable-DAV also reads a
 *   string `error` as the *type* — otherwise a legacy body produced a correct
 *   message and a `null` type, which sent it through the generic fallback and
 *   lost the specific wording.
 * - **Edge-Sonic's prose test** for a non-JSON body: an Access login page or a
 *   proxy's HTML error page is not a message an operator can act on, so markup
 *   is reported as absent rather than quoted into a notice bar. Short,
 *   single-line, tag-free text *is* surfaced, truncated.
 * - **Truncation** at 500 characters, from every copy that has one: an
 *   unbounded error string from a proxy page is a rendering hazard.
 * - **`text()` then `JSON.parse`, never `json()` with a `text()` fallback** —
 *   Edge-Sonic's comment records why the old shape cannot work: `json()`
 *   consumes the body stream before it fails to parse, so the second read
 *   returned `''` and the "not JSON" branch was unreachable.
 *
 * **3. Empty bodies.** Durable-DAV's fix is the one kept: a `204`, and an empty
 * body from an edge error page, resolve to `undefined` rather than throwing a
 * `SyntaxError` — which used to report a generic failure for an operation that
 * had actually succeeded (credential revoke). AWS-AccessBridge resolved the same
 * case to `{}`; `undefined` is the honest answer for "there is no body".
 *
 * D1 session bookmarks are on by default (`bookmarks`); see `./bookmarks.ts`.
 *
 * ## What is deliberately not here
 *
 * - **`apiAuthedFirst`** (Edge-Git) — a public-fallback policy with
 *   fail-closed 401/403/404 handling, specific to that app's two-surface API.
 * - **WebDAV `readDav`** (Durable-DAV, Durable-DAV-Router) — it accepts `207
 *   Multi-Status` as success, which is a WebDAV rule, not an HTTP rule. A
 *   consumer needing XML calls `client.request` and reads `response.text()`
 *   itself.
 * - **The `/user` base path.** Edge-Sonic bakes it in; the others pass full
 *   paths. `baseUrl` is an option here, defaulting to empty, so the caller
 *   decides.
 */

/**
The `fetch` shape a client is built on: same-origin by default, no token in JavaScript.
*/
type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface ApiRequestInit {
  method?: string;
  /**
   * Serialized as JSON with a matching `Content-Type`, except a `FormData`, which is sent as is: the runtime
   * writes `multipart/form-data` with its own boundary, and any `Content-Type` header is dropped (a hand-set one
   * has no boundary and breaks the upload).
   */
  body?: unknown;
  headers?: HeadersInit;
  signal?: AbortSignal | null;
  /**
  Passed through to `fetch`; omitted leaves the browser default.

  It is a standard `RequestInit` field, so a caller that needs `'no-store'`
  (an auth probe that must never read a cached page) or `'reload'` does not have
  to reach around the client to set it.
  */
  cache?: RequestCache;
  /**
   * How a 2xx body is read. `'json'` (the default) parses it; `'text'` returns it as a string, unparsed (a `204` or
   * an empty body is `''`), and sends `Accept: text/*` unless the caller set one. Failures are still decoded as the
   * `{Exception}` envelope.
   */
  responseType?: 'json' | 'text';
}

interface CreateApiClientOptions {
  /**
  Prepended to every path; `''` (the default) sends the path as given.
  */
  baseUrl?: string;
  /**
  Headers merged into every request; a per-request header wins over these.
  */
  headers?: HeadersInit;
  /**
  Passed through to `fetch`; omitted leaves the browser default.
  */
  credentials?: RequestCredentials;
  /**
  Truncation limit for a server-provided error message. Defaults to 500.
  */
  maxErrorMessageLength?: number;
  /**
   * D1 session bookmarks: `true` (the default) keeps them in a store private to
   * this client, a `BookmarkStore` shares one, `false` never sends or stores one.
   */
  bookmarks?: boolean | BookmarkStore;
}

interface ApiClient {
  /**
  One request. Throws a `ServiceError`; resolves to the parsed JSON body.
  */
  request<T>(path: string, init?: ApiRequestInit): Promise<T>;
  get<T>(path: string, params?: QueryParams): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string, body?: unknown): Promise<T>;
}

function mergeHeaders(base: HeadersInit | undefined, overrides?: HeadersInit): Headers {
  const headers = new Headers(base);
  if (overrides === undefined) {
    return headers;
  }
  for (const [name, value] of new Headers(overrides)) {
    headers.set(name, value);
  }
  return headers;
}

/**
 * Builds a client over a `fetch` implementation.
 *
 * ```ts
 * const api = createApiClient(fetch, { baseUrl: '/user' });
 * const me = await api.get<CurrentUser>('/me');
 * ```
 *
 * The `fetchFn` parameter is what makes this testable without a network and
 * swappable for an instrumented wrapper; in a browser it is the global `fetch`.
 * Memoize the client (a module constant, or `useMemo`) — `useCurrentUser`
 * deliberately does not re-fetch when a new client instance appears, but a new
 * instance per render still churns.
 */
function createApiClient(fetchFn: FetchFn, options: CreateApiClientOptions = {}): ApiClient {
  const baseUrl = options.baseUrl ?? '';
  const maxErrorMessageLength = options.maxErrorMessageLength ?? MAX_ERROR_MESSAGE_LENGTH;
  const bookmarks = resolveBookmarkStore(options.bookmarks);

  async function request<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase();
    const url = `${baseUrl}${path}`;
    const hasBody = init.body !== undefined;
    const headers = mergeHeaders(options.headers, init.headers);
    // Same-origin only, and no token in JavaScript: the Cloudflare Access
    // session cookie rides along under the default credentials, and there is no
    // place for a token to leak to. Both defaults yield to an explicit header
    // — a consumer that wants XML passes its own `Accept`.
    if (!headers.has('Accept')) {
      headers.set('Accept', init.responseType === 'text' ? 'text/*' : 'application/json');
    }
    const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData;
    if (isForm) {
      headers.delete('Content-Type');
    } else if (hasBody && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const bookmark = bookmarks?.get() ?? null;
    if (bookmark !== null && !headers.has(D1_BOOKMARK_HEADER)) {
      headers.set(D1_BOOKMARK_HEADER, bookmark);
    }
    const requestInit: RequestInit = { method, headers };
    if (options.credentials !== undefined) {
      requestInit.credentials = options.credentials;
    }
    if (hasBody) {
      requestInit.body = isForm ? (init.body as FormData) : JSON.stringify(init.body);
    }
    if (init.signal !== undefined && init.signal !== null) {
      requestInit.signal = init.signal;
    }
    if (init.cache !== undefined) {
      requestInit.cache = init.cache;
    }

    const context = `${method} ${url}`;
    let response: Response;
    try {
      response = await fetchFn(url, requestInit);
    } catch (cause) {
      // The transport never answered — offline, DNS, CORS, an aborted signal.
      // There is no status to report, so the failure normalizes through
      // `ServiceError.from` like any other unknown throw. A caller that cancels
      // its own request therefore sees a 500-shaped error too; the taxonomy has
      // no "aborted" class, and swallowing it here would hide real transport
      // failures. A caller that cancels should not surface the rejection.
      throw ServiceError.from(cause);
    }
    // Read on every status: a failed write still advanced the session.
    const nextBookmark = response.headers.get(D1_BOOKMARK_HEADER);
    if (bookmarks !== null && nextBookmark !== null) {
      bookmarks.set(nextBookmark);
    }
    if (!response.ok) {
      throw await serviceErrorFromResponse(response, { maxErrorMessageLength });
    }
    return (init.responseType === 'text' ? readText(response) : readJson<T>(response, context)) as Promise<T>;
  }

  async function readText(response: Response): Promise<string> {
    if (response.status === 204) return '';
    try {
      return await response.text();
    } catch (cause) {
      throw ServiceError.from(cause);
    }
  }

  async function readJson<T>(response: Response, context: string): Promise<T> {
    if (response.status === 204) {
      return undefined as T;
    }
    let text: string;
    try {
      text = await response.text();
    } catch (cause) {
      throw ServiceError.from(cause);
    }
    if (text.trim() === '') {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      // A 2xx body that is not JSON is an HTML error page from a proxy. It must
      // surface as a ServiceError, not a SyntaxError, so the caller's error
      // handling has one shape to recognize.
      throw new HttpStatusError(response.status, `Malformed response body: ${context}`, null);
    }
  }

  return {
    request,
    get: async <T>(path: string, params?: QueryParams): Promise<T> =>
      request<T>(`${path}${params === undefined ? '' : buildQuery(params)}`),
    post: async <T>(path: string, body?: unknown): Promise<T> => request<T>(path, { method: 'POST', body }),
    put: async <T>(path: string, body?: unknown): Promise<T> => request<T>(path, { method: 'PUT', body }),
    patch: async <T>(path: string, body?: unknown): Promise<T> => request<T>(path, { method: 'PATCH', body }),
    delete: async <T>(path: string, body?: unknown): Promise<T> => request<T>(path, { method: 'DELETE', body }),
  };
}

export { createApiClient };
export type { ApiClient, ApiRequestInit, CreateApiClientOptions, FetchFn };

export { type ServiceErrorFromResponseOptions, HttpStatusError, serviceErrorFromResponse, MAX_ERROR_MESSAGE_LENGTH } from './apiErrors.ts';
export { type QueryValue, buildQuery, type QueryParams } from './apiQuery.ts';
