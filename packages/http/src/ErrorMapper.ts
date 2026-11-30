/**
 * Error → response mapping at the HTTP boundary.
 *
 * Converged from `errors/ErrorMapper.ts` in Durable-DAV-Router, Edge-Git and
 * Edge-Sonic. Edge-Sonic's split is the one that survived, because it is the
 * only one that states **why** it splits: by surface, not by convenience.
 *
 * ## One surface, one dialect
 *
 * The `{Exception:{Type,Message}}` envelope is the family's established wire
 * format and the one the SPAs decode. A protocol surface with its own envelope —
 * Subsonic, WebDAV, CalDAV — must answer in *that* envelope, because a client
 * parsing that surface has no way to interpret anything else: a 401 carrying an
 * unrecognized body renders as "server error" and the client retries.
 *
 * So the split is by surface, and a caller declares which one it is on rather
 * than each handler deciding for itself. A surface that has its own dialect
 * supplies {@link ErrorMapperOptions.toResponse}; everything else gets the
 * canonical envelope.
 *
 * ## A 5xx never carries its own message
 *
 * `expose` in `@rexezuge/errors` already decides this, and this mapper is where
 * that decision becomes bytes. A D1 error names tables and columns; an upstream
 * body can carry a stack. The substitution lives here once rather than in every
 * boundary mapper.
 *
 * ## A 404 is a 404
 *
 * `NotFoundError` maps to 404 and stays 404. A surface that needs a protocol code
 * for absence (Subsonic's `code=70`) supplies its own mapper; this one does not
 * second-guess the taxonomy into something a client can misread.
 *
 * ## What else converged here
 *
 * Zod and chanfana validation failures (a 400 naming the first issue), raw `D1_`
 * errors (a masked `DatabaseError`), a retryable `DatabaseError` (503) and a spent
 * D1 daily allowance (503 + `Retry-After`, through the {@link DailyLimitDetector}
 * port) — the union of Edge-Git, Edge-Sonic, Durable-DAV-Router and Mail-Meow's
 * boundary mappers. See `errorClassification.ts`.
 */
import { DatabaseError, ServiceError } from '@rexezuge/errors';
import { SYSTEM_CLOCK } from '@rexezuge/shared';
import type { Clock } from '@rexezuge/shared';
import { catalogMessageFor, MappedServiceError, toServiceError } from './errorClassification.ts';
import { MethodGuardError } from './requestGuards.ts';

/**
 * A D1 daily-allowance detector, structurally: `@rexezuge/d1`'s
 * `isD1DailyLimitError` satisfies it. A port rather than an import because
 * `http` may only depend on `errors` and `shared`.
 */
type DailyLimitDetector = (error: unknown) => { readonly resetsAt: number; readonly message?: string } | null;

/**
The longest `message` a daily-limit detector may publish on the 503; longer text is cut.
*/
const DAILY_LIMIT_MESSAGE_MAX = 200;

/**
 * The detector's own wording for the 503, made safe to publish: a string, control characters dropped, whitespace
 * collapsed, cut to {@link DAILY_LIMIT_MESSAGE_MAX}. `null` (use the catalog message) for anything else, or empty.
 * The text comes from the detector, never from the caught error, so no raw D1 message can reach the wire this way.
 */
function dailyLimitMessage(message: unknown): string | null {
  if (typeof message !== 'string') return null;
  const clean = [...message]
    .map((char) => ((char.codePointAt(0) as number) < 32 || char === '\u007F' ? ' ' : char))
    .join('')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .slice(0, DAILY_LIMIT_MESSAGE_MAX)
    .trim();
  return clean === '' ? null : clean;
}

interface ErrorMapperOptions {
  /**
   * The HTTP status when the error carries none it should publish. Defaults to
   * 500 — a non-`ServiceError` that reached the boundary is an unknown failure.
   */
  fallbackStatus?: number;
  /**
  A surface-specific dialect. Returns `undefined` to fall through to the default.
  */
  toResponse?(error: ServiceError, status: number): Response | undefined;
  /**
  Adds headers to the response (e.g. `Retry-After` on a 429).
  */
  headers?(status: number, error: ServiceError): Record<string, string>;
  /**
   * Recognise a spent D1 daily allowance (pass `isD1DailyLimitError` from
   * `@rexezuge/d1`). Such a failure answers `503 ServiceUnavailable` with a
   * `Retry-After` until the reset, so a client does not retry straight into it. The detector's result may carry a
   * `message` (a string, control characters dropped, cut to 200 characters) that replaces the catalog wording on the 503
   * (e.g. "The daily database allowance is spent; it resets at 00:00 UTC.").
   */
  dailyLimit?: DailyLimitDetector;
  /**
  The clock `Retry-After` is computed against. Defaults to the system clock.
  */
  clock?: Clock;
}

/**
What a caught value becomes on the wire, before any framework writes it.
*/
interface MappedError {
  status: number;
  body: { Exception: { Type: string; Message: string } };
  headers: Record<string, string>;
  /**
  The taxonomy error the body was built from — for logging its `type`, never its message.
  */
  error: ServiceError;
}

const INTERNAL_SERVER_MESSAGE = 'The server encountered an internal error and was unable to complete your request.';

/**
 * The canonical wire body.
 *
 * A 4xx keeps its message; a 5xx is masked. This is the `{Exception:{…}}`
 * envelope every SPA in the family decodes, and the one a surface with no
 * dialect of its own should answer in.
 */
function errorBody(error: ServiceError): { Exception: { Type: string; Message: string } } {
  return {
    Exception: {
      Type: error.type,
      Message: error.expose ? error.message : INTERNAL_SERVER_MESSAGE,
    },
  };
}

/**
 * A transient D1 failure is a 503, not a 500: `retryable` already says a retry
 * is meaningful, and a 500 tells a client the opposite. A spent daily allowance
 * is a 503 with a known wait.
 */
function refine(
  error: unknown,
  serviceError: ServiceError,
  options: ErrorMapperOptions,
): { error: ServiceError; retryAfter: number | null } {
  const limit = options.dailyLimit?.(error) ?? null;
  if (limit !== null) {
    const now = (options.clock ?? SYSTEM_CLOCK).now();
    const unavailable = new MappedServiceError(
      503,
      'ServiceUnavailable',
      dailyLimitMessage(limit.message) ?? catalogMessageFor('ServiceUnavailable'),
      {
        cause: error,
        expose: true,
      },
    );
    return { error: unavailable, retryAfter: Math.max(1, Math.ceil((limit.resetsAt - now) / 1000)) };
  }
  if (serviceError instanceof DatabaseError && serviceError.retryable) {
    return { error: new MappedServiceError(503, 'ServiceUnavailable', serviceError.message, { cause: error }), retryAfter: null };
  }
  return { error: serviceError, retryAfter: null };
}

/**
 * Map a caught value to its status, envelope and headers, framework-free.
 *
 * The one decision table behind `errorResponseFromUnknown`, the `/hono`
 * `onError` handler and `FamilyRoute`, so a failure answers identically
 * whichever layer caught it.
 */
function mapError(error: unknown, options: ErrorMapperOptions = {}): MappedError {
  const refined = refine(error, toServiceError(error), options);
  const serviceError = refined.error;
  const status = serviceError.status || options.fallbackStatus || 500;
  const headers = { ...options.headers?.(status, serviceError) };
  if (refined.retryAfter !== null) headers['Retry-After'] = String(refined.retryAfter);
  if (serviceError instanceof MethodGuardError) headers['Allow'] = serviceError.allow;
  return { status, body: errorBody(serviceError), headers, error: serviceError };
}

/**
 * Map a caught value to a `Response`.
 *
 * The `json`-shaped callback is injected rather than imported from Hono so this
 * module stays free of the `Context` generic: a caller passes its own `c.json`,
 * which is what makes it usable from a bare-`Request` dispatcher as well.
 *
 * Named for what it accepts: `ServiceError#toErrorResponse()` in
 * `@rexezuge/errors` is a different function (a payload, not a `Response`).
 */
function errorResponseFromUnknown(
  error: unknown,
  json: (body: unknown, status: number, headers?: Record<string, string>) => Response,
  options: ErrorMapperOptions = {},
): Response {
  const mapped = mapError(error, options);
  const custom = options.toResponse?.(mapped.error, mapped.status);
  if (custom) return custom;
  return json(mapped.body, mapped.status, mapped.headers);
}

/**
 * @deprecated Renamed to {@link errorResponseFromUnknown}: the old name collides
 * with `ServiceError#toErrorResponse` in `@rexezuge/errors`. Removed in 2.0; the
 * kit codemod rewrites imports from `@rexezuge/http`.
 */
const toErrorResponse: typeof errorResponseFromUnknown = errorResponseFromUnknown;

export { errorBody, errorResponseFromUnknown, mapError, toErrorResponse, DAILY_LIMIT_MESSAGE_MAX, INTERNAL_SERVER_MESSAGE };
export { toServiceError } from './errorClassification.ts';
export type { DailyLimitDetector, ErrorMapperOptions, MappedError };
