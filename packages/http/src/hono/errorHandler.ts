/**
 * The app-level error boundary: `app.onError` and `app.notFound`.
 *
 * Every family worker ended its chain in one of two broken places: the
 * entrypoint's catch-all (a bare `Internal Error` *text* 500 the SPA cannot
 * parse), or Hono's default `onError` (the same, plus a `console.error` of the
 * caught value). This boundary answers the `{Exception:{Type,Message}}` envelope
 * for anything that escapes a route or a middleware — including a throwing
 * `beforeAuth` hook — through the kit mapper, so a failure answers identically
 * whichever layer caught it.
 */
import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import { routePath } from 'hono/route';
import { CATALOG, NotFoundError, ServiceError } from '@rexezuge/errors';
import { ErrorDocument } from '../errorDocument.ts';
import { mapError } from '../ErrorMapper.ts';
import type { ErrorMapperOptions, MappedError } from '../ErrorMapper.ts';
import { errorRequestContext } from './errorContext.ts';
import type { ErrorRequestContext } from './errorContext.ts';
import { sensitivePathMatcher } from '../securityHeaders.ts';
import type { PathMatcher } from '../securityHeaders.ts';
import type { HttpLogger } from './types.ts';

/**
 * What a {@link ErrorShape} may see of a failure: the facts the kit has already decided to publish, and nothing
 * else. `message` is the exposed message of a 4xx or the generic masked one of a 5xx, never a raw 5xx message;
 * the raw error, its stack and its cause are not reachable from here.
 */
interface ShapedError {
  readonly status: number;
  /**
  The taxonomy type (`Unauthorized`, `RateLimited`, ...).
  */
  readonly type: string;
  /**
  The catalog machine code (`UNAUTHORIZED`), or `null` for a type the catalog does not know.
  */
  readonly code: string | null;
  readonly message: string;
}

/**
 * A per-path error dialect for the **body** only: an OpenAI-compatible `/v1/*` gateway answers
 * `{ error: { message, type, code } }` while the rest of the app keeps the `{ Exception }` envelope. The first
 * shape whose `match` accepts the request path wins. Status, `Allow` / `Retry-After` headers, masking, redaction
 * and logging stay the kit's: a shape cannot change them. A `toBody` that throws or returns something that is not
 * JSON-serializable falls back to the default envelope.
 *
 * `toBody` may instead return an {@link ErrorDocument} (`errorDocument(body, 'application/xml')`) to answer a
 * non-JSON body, e.g. `DAV:error` XML. The media type is restricted to an allow-list of inert types.
 */
interface ErrorShape {
  match: PathMatcher;
  /**
   * `request` is optional to implement (a one-argument callback keeps working): a read-only {@link ErrorRequestContext}
   * with the URL, method, credential-free headers and the locale, never the body.
   */
  toBody(error: ShapedError, request: ErrorRequestContext): unknown;
}

/**
What a {@link ErrorBoundaryOptions.reportUnhandled} sink is told about the request, beside the raw error.
*/
interface UnhandledContext {
  readonly status: number;
  readonly requestId: string | undefined;
  readonly method: string;
  /**
  The registered route pattern (`/user/:id`), not the concrete URL.
  */
  readonly route: string;
}

/**
 * The error boundary's options: the mapper's, plus the one open door for diagnosis.
 *
 * Closed: the kit's own log line never carries the caught value, its message or its stack. Open: `reportUnhandled`
 * receives the **raw** error for every 5xx, for an app that ships to a log sink it controls (and has decided what may
 * reach it). A sink that throws is swallowed: reporting must never change the response.
 */
interface ErrorBoundaryOptions extends ErrorMapperOptions {
  /**
   * Per-path body dialects, used by this boundary and by every guard rejection that answers directly (method,
   * body size, content type, origin, rate limit, auth). A surface-wide `toResponse` still wins over a shape.
   */
  shapes?: readonly ErrorShape[];
  /**
   * Where a shape's `request.locale` comes from. Defaults to the first well-formed tag of `Accept-Language`; give a
   * resolver when the locale lives elsewhere (a cookie, a user setting). It receives the same read-only context; an
   * answer that is not a well-formed BCP 47 tag, or a throw, leaves `locale` absent.
   */
  locale?: (request: ErrorRequestContext) => string | undefined;
  reportUnhandled?(error: unknown, context: UnhandledContext): void;
}

/**
 * The class name of what was thrown, never its message; the `typeof` of a value that is not an object.
 */
function errorNameOf(error: unknown): string {
  if (typeof error !== 'object' || error === null) return typeof error;
  const name: unknown = (error as { constructor?: { name?: unknown } }).constructor?.name;
  return typeof name === 'string' && name !== '' ? name : 'Object';
}

/**
 * Log one mapped failure. Static message, then one `key=value` primitive per field: the caught value and its
 * message never reach the sink (a D1 message names tables; an upstream body can carry a token). What it does carry
 * is enough to find the failure: the status, the error type, the class name, the taxonomy code of a `ServiceError`,
 * the request id, the method and the route pattern (never the concrete path or its query).
 *
 * The fields are separate string arguments rather than one object on purpose: a logger in strict redaction mode
 * replaces every object argument with `[redacted object]`, which would blank the one line that says what went wrong.
 * Plain strings survive strict mode (through its pattern rules) and read the same in the default mode.
 */
function logMapped(logger: HttpLogger | undefined, mapped: MappedError, fields: Record<string, unknown>): void {
  if (!logger) return;
  const all: Record<string, unknown> = { type: mapped.error.type, status: mapped.status, ...fields };
  const args = Object.entries(all)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .map(([key, value]) => `${key}=${String(value)}`);
  if (mapped.status >= 500) {
    logger.error('Request failed with a server error', ...args);
  } else {
    logger.warn('Request rejected', ...args);
  }
}

/**
 * Map, log and answer one failure on a Hono context. Shared by `onError` and
 * `FamilyRoute`, so both produce byte-identical envelopes.
 */
function shapedBody(
  shapes: readonly ErrorShape[] | undefined,
  c: Context,
  mapped: MappedError,
  resolveLocale: ErrorBoundaryOptions['locale'],
): { body: string; contentType: string } | null {
  const shape = shapes?.find((entry) => sensitivePathMatcher(entry.match)(c.req.path));
  if (shape === undefined) return null;
  try {
    const type = mapped.error.type;
    const shaped = shape.toBody(
      {
        status: mapped.status,
        type,
        code: CATALOG[type as keyof typeof CATALOG]?.code ?? null,
        message: mapped.body.Exception.Message,
      },
      errorRequestContext(c.req.raw, resolveLocale),
    );
    if (shaped instanceof ErrorDocument) return { body: shaped.body, contentType: `${shaped.contentType}; charset=utf-8` };
    const json = JSON.stringify(shaped);
    return typeof json === 'string' ? { body: json, contentType: 'application/json' } : null;
  } catch {
    // A broken dialect must not turn a mapped failure into a second one: the default envelope answers.
    return null;
  }
}

function respondWithError(c: Context, error: unknown, options: ErrorBoundaryOptions = {}): Response {
  const mapped = mapError(error, options);
  const custom = options.toResponse?.(mapped.error, mapped.status);
  const requestId = c.get('requestId') as string | undefined;
  const route = routePath(c);
  const fields: Record<string, unknown> = { requestId, method: c.req.method, route, errorName: errorNameOf(error) };
  if (error instanceof ServiceError) fields['errorCode'] = CATALOG[error.type as keyof typeof CATALOG]?.code ?? error.type;
  logMapped(c.get('logger') as HttpLogger | undefined, mapped, fields);
  if (mapped.status >= 500 && options.reportUnhandled !== undefined) {
    try {
      options.reportUnhandled(error, { status: mapped.status, requestId, method: c.req.method, route });
    } catch {
      // A failing sink must not turn a mapped failure into a second one.
    }
  }
  if (custom !== undefined) return custom;
  const shaped = shapedBody(options.shapes, c, mapped, options.locale);
  if (shaped !== null)
    return new Response(shaped.body, { status: mapped.status, headers: { ...mapped.headers, 'Content-Type': shaped.contentType } });
  return Response.json(mapped.body, { status: mapped.status, headers: mapped.headers });
}

function createErrorHandler(options: ErrorBoundaryOptions = {}): ErrorHandler {
  return (error: unknown, c: Context): Response => respondWithError(c, error, options);
}

/**
A miss is a `404 NotFound` envelope, never Hono's `404 Not Found` text. It answers through the same options as
`onError` (a surface `toResponse`, per-path `shapes`, `headers`), so a miss on a shaped path is shaped too.
*/
function createNotFoundHandler(options: ErrorBoundaryOptions = {}): NotFoundHandler {
  return (c: Context): Response =>
    respondWithError(c, new NotFoundError(`No route matches ${c.req.method} ${new URL(c.req.url).pathname}.`), options);
}

/**
The context key `FamilyRoute` and the guards read the app's mapper options from.
*/
const ERROR_OPTIONS_KEY = 'errorMapperOptions';

/**
 * Answer an expected rejection from inside a middleware, through the same boundary `onError` uses, instead of
 * throwing it. The envelope, headers and log line are those `onError` would have produced; the difference is
 * that no promise is rejected, so a runtime that reports a rejection eagerly (workerd) has nothing to report.
 * The outer middleware (security headers, request id) still decorates the response once `next()` returns.
 */
function answerRejection(c: Context, error: unknown): Response {
  const options = c.get(ERROR_OPTIONS_KEY as never) as ErrorBoundaryOptions | undefined;
  c.res = respondWithError(c, error, options);
  return c.res;
}

export { answerRejection, createErrorHandler, createNotFoundHandler, ERROR_OPTIONS_KEY, respondWithError };
export type { ErrorBoundaryOptions, ErrorShape, ShapedError, UnhandledContext };
