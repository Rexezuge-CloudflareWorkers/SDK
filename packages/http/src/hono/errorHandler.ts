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
import { mapError } from '../ErrorMapper.ts';
import type { ErrorMapperOptions, MappedError } from '../ErrorMapper.ts';
import type { HttpLogger } from './types.ts';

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
 * Log one mapped failure. Static message, plain fields: the caught value and its
 * message never reach the sink (a D1 message names tables; an upstream body can
 * carry a token). What it does carry is enough to find the failure: the class name,
 * the taxonomy code of a `ServiceError`, the request id, the method and the route pattern.
 */
function logMapped(logger: HttpLogger | undefined, mapped: MappedError, fields: Record<string, unknown>): void {
  if (!logger) return;
  const all = { type: mapped.error.type, status: mapped.status, ...fields };
  if (mapped.status >= 500) {
    logger.error('Request failed with a server error', all);
  } else {
    logger.warn('Request rejected', all);
  }
}

/**
 * Map, log and answer one failure on a Hono context. Shared by `onError` and
 * `FamilyRoute`, so both produce byte-identical envelopes.
 */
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
  return custom ?? Response.json(mapped.body, { status: mapped.status, headers: mapped.headers });
}

function createErrorHandler(options: ErrorBoundaryOptions = {}): ErrorHandler {
  return (error: unknown, c: Context): Response => respondWithError(c, error, options);
}

/**
A miss is a `404 NotFound` envelope, never Hono's `404 Not Found` text.
*/
function createNotFoundHandler(): NotFoundHandler {
  return (c: Context): Response =>
    respondWithError(c, new NotFoundError(`No route matches ${c.req.method} ${new URL(c.req.url).pathname}.`));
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
export type { ErrorBoundaryOptions, UnhandledContext };
