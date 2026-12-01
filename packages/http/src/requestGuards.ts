/**
 * Request hardening and the CSRF/origin guard, framework-free.
 *
 * Converged from four shapes of the same idea:
 *
 * - AWS-AccessBridge `apps/api/src/middleware/RequestGuards.ts` — `Sec-Fetch-Site`
 *   must be `same-origin`/`none`, and a mutating request with a body must declare
 *   `application/json` (the one type a cross-site HTML form cannot send).
 * - Image-Host `apps/api/src/middleware/MiddlewareHandlers.ts` — `Origin`, else
 *   `Referer`, must equal the request origin; **both absent is a rejection**.
 * - Pigeongram `packages/backend-services/src/session/origin.ts` — the allow-list
 *   is the request origin plus configured origins (`ALLOWED_ORIGINS`,
 *   `PAGES_ORIGIN`), and `Sec-Fetch-Site` alone never *admits* a request: a client
 *   controls it as much as `Origin`.
 * - The `MAX_JSON_BODY_BYTES` ceilings in the Durable-DAV / Edge-Git route bases.
 *
 * Every check answers a `ServiceError` or `null` rather than a `Response`, so the
 * caller's error boundary renders it in its own dialect — the `/hono` middleware
 * throws it into `app.onError`, a Durable Object maps it itself.
 *
 * ## Why the strict defaults
 *
 * Cloudflare Access cookies are `SameSite=None` by design (they survive the
 * login redirect), so the cookie is not a CSRF defence. A browser always sends
 * `Origin` or `Referer` on a cross-origin mutation, so their joint absence means
 * a non-browser caller — which a cookie-authenticated surface does not serve
 * unless the app opts in with `allowMissingOrigin`.
 */
import { ForbiddenError, MethodNotAllowedError, PayloadTooLargeError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import type { ServiceError } from '@rexezuge/errors';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
The methods a family API answers; anything else is a 405 before routing.
*/
const DEFAULT_ALLOWED_METHODS: readonly string[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

/**
One MiB — the ceiling every converged route base used for a JSON body.
*/
const DEFAULT_MAX_BODY_BYTES = 1_048_576;

const CROSS_SITE_MESSAGE = 'Cross-origin request rejected.';

interface OriginGuardOptions {
  /**
   * Origins trusted in addition to the request's own (a Pages origin, a custom
   * domain). Entries are normalised through `URL`; an unparseable one is dropped.
   */
  allowedOrigins?: readonly string[];
  /**
   * Admit a mutation that carries neither `Origin` nor `Referer`. Off by default:
   * see the file header. Turn it on only for a surface that also serves
   * non-browser callers with a non-cookie credential.
   */
  allowMissingOrigin?: boolean;
}

function isMutatingMethod(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

/**
 * Whether the request asks for a WebSocket upgrade (`Upgrade: websocket`, any method, any case). A browser
 * opens one with a `GET` that is not subject to CORS, so it is the cross-site WebSocket hijacking vector.
 */
function isWebSocketUpgrade(request: Request): boolean {
  const upgrade = request.headers.get('upgrade');
  if (upgrade === null) return false;
  return upgrade.split(',').some((token) => token.trim().toLowerCase() === 'websocket');
}

function originOf(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

/**
The origin a request claims: `Origin`, else the `Referer`'s origin, else `null`.
*/
function requestOrigin(request: Request): string | null {
  return originOf(request.headers.get('origin')) ?? originOf(request.headers.get('referer'));
}

/**
 * The CSRF guard for a cookie-authenticated surface. Safe methods pass; a
 * mutation, or a WebSocket upgrade (cross-site WebSocket hijacking, which CORS does not cover and which
 * therefore counts as a mutation whatever its method), passes only when it is not declared cross-site and its origin is
 * allow-listed.
 */
function checkOrigin(request: Request, options: OriginGuardOptions = {}): ServiceError | null {
  if (!isMutatingMethod(request.method) && !isWebSocketUpgrade(request)) return null;

  // A rejection signal only, never an admission: `same-site` is a sibling
  // subdomain, which is exactly the attacker a CSRF guard exists to stop.
  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return new ForbiddenError(CROSS_SITE_MESSAGE);
  }

  const origin = requestOrigin(request);
  if (origin === null) return options.allowMissingOrigin ? null : new ForbiddenError(CROSS_SITE_MESSAGE);

  const allowed = new Set<string>();
  const own = originOf(request.url);
  if (own !== null) allowed.add(own);
  for (const entry of options.allowedOrigins ?? []) {
    const normalized = originOf(entry);
    if (normalized !== null) allowed.add(normalized);
  }
  return allowed.has(origin) ? null : new ForbiddenError(CROSS_SITE_MESSAGE);
}

/**
 * The 405 the method guard throws. It carries the configured allow-list as an `Allow` header value (RFC 9110
 * §15.5.6 requires one), which `mapError` copies onto the response, so every surface that maps it (`onError`,
 * `FamilyRoute`, `errorResponseFromUnknown`) answers with the header.
 */
class MethodGuardError extends MethodNotAllowedError {
  /**
  The `Allow` header value: the configured methods, upper-cased and de-duplicated.
  */
  readonly allow: string;

  constructor(allowed: readonly string[]) {
    super();
    this.allow = [...new Set(allowed.map((entry) => entry.toUpperCase()))].join(', ');
  }
}

/**
A method outside the allow-list is a 405 (with `Allow`), before any route or auth runs.
*/
function checkMethod(method: string, allowed: readonly string[] = DEFAULT_ALLOWED_METHODS): ServiceError | null {
  const upper = method.toUpperCase();
  return allowed.some((entry) => entry.toUpperCase() === upper) ? null : new MethodGuardError(allowed);
}

/**
 * Whether a request carries a body, answered conservatively: only an explicit
 * `Content-Length: 0` is body-less. A request with neither framing header has an
 * *unknown* body, not an empty one (AWS-AccessBridge's rule).
 */
function hasBody(request: Request): boolean {
  const length = request.headers.get('content-length');
  return length === null || length.trim() !== '0';
}

/**
 * A mutating request with a body must declare one of `allowed` (default
 * `application/json`). `text/plain` and form encodings are what a cross-site
 * form can send, so refusing them also closes content-type confusion.
 */
function checkContentType(request: Request, allowed: readonly string[] = ['application/json']): ServiceError | null {
  if (!isMutatingMethod(request.method) || request.method.toUpperCase() === 'DELETE' || !hasBody(request)) return null;
  const declared = (request.headers.get('content-type') ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return allowed.some((type) => type.toLowerCase() === declared) ? null : new UnsupportedMediaTypeError();
}

/**
 * A declared `Content-Length` over the ceiling is a 413 before the body is read.
 * This is the cheap half; the `/hono` middleware also caps the stream, because a
 * chunked request declares nothing.
 */
function checkContentLength(request: Request, maxBytes: number = DEFAULT_MAX_BODY_BYTES): ServiceError | null {
  const raw = request.headers.get('content-length');
  if (raw === null) return null;
  const length = Number(raw.trim());
  return Number.isFinite(length) && length > maxBytes ? new PayloadTooLargeError() : null;
}

export {
  MethodGuardError,
  checkContentLength,
  checkContentType,
  checkMethod,
  checkOrigin,
  isMutatingMethod,
  isWebSocketUpgrade,
  requestOrigin,
  DEFAULT_ALLOWED_METHODS,
  DEFAULT_MAX_BODY_BYTES,
};
export type { OriginGuardOptions };
