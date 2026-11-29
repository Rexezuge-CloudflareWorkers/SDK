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
import { NotFoundError } from '@rexezuge/errors';
import { mapError } from '../ErrorMapper.ts';
import type { ErrorMapperOptions, MappedError } from '../ErrorMapper.ts';
import type { HttpLogger } from './types.ts';

/**
 * Log one mapped failure. Static message, plain fields: the caught value and its
 * message never reach the sink (a D1 message names tables; an upstream body can
 * carry a token).
 */
function logMapped(logger: HttpLogger | undefined, mapped: MappedError, requestId: string | undefined): void {
  if (!logger) return;
  const fields = { type: mapped.error.type, status: mapped.status, requestId };
  if (mapped.status >= 500) {
    logger.error('Request failed with a server error', fields);
  } else {
    logger.warn('Request rejected', fields);
  }
}

/**
 * Map, log and answer one failure on a Hono context. Shared by `onError` and
 * `FamilyRoute`, so both produce byte-identical envelopes.
 */
function respondWithError(c: Context, error: unknown, options: ErrorMapperOptions = {}): Response {
  const mapped = mapError(error, options);
  const custom = options.toResponse?.(mapped.error, mapped.status);
  logMapped(c.get('logger') as HttpLogger | undefined, mapped, c.get('requestId') as string | undefined);
  return custom ?? Response.json(mapped.body, { status: mapped.status, headers: mapped.headers });
}

function createErrorHandler(options: ErrorMapperOptions = {}): ErrorHandler {
  return (error: unknown, c: Context): Response => respondWithError(c, error, options);
}

/**
A miss is a `404 NotFound` envelope, never Hono's `404 Not Found` text.
*/
function createNotFoundHandler(): NotFoundHandler {
  return (c: Context): Response =>
    respondWithError(c, new NotFoundError(`No route matches ${c.req.method} ${new URL(c.req.url).pathname}.`));
}

export { createErrorHandler, createNotFoundHandler, respondWithError };
