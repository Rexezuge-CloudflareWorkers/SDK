/**
 * The request-hardening middleware: the Hono form of `../requestGuards.ts`.
 *
 * Converged from `apps/api/src/middleware/HttpHardening.ts` (Mail-Bee, Mail-Meow,
 * Mail-Otter, Pigeongram), AWS-AccessBridge's `RequestGuards.ts`, Image-Host's
 * `csrfProtectionHandler` and Pigeongram's `session/origin.ts`. Each guard
 * **throws** its `ServiceError` rather than answering, so the rejection reaches
 * `app.onError` and leaves in the same envelope (and with the same security
 * headers and request id) as every other failure.
 */
import { bodyLimit } from 'hono/body-limit';
import type { MiddlewareHandler } from 'hono';
import { PayloadTooLargeError } from '@rexezuge/errors';
import {
  checkContentLength,
  checkContentType,
  checkMethod,
  checkOrigin,
  DEFAULT_ALLOWED_METHODS,
  DEFAULT_MAX_BODY_BYTES,
} from '../requestGuards.ts';
import { sensitivePathMatcher } from '../securityHeaders.ts';
import type { PathMatcher } from '../securityHeaders.ts';
import { resolveFromEnv } from './types.ts';
import type { FromEnv } from './types.ts';

interface OriginPolicy<E> {
  /**
  The cookie-authenticated surfaces to guard. Defaults to `['/user/*']`.
  */
  paths?: readonly string[];
  /**
  Origins trusted besides the request's own (a Pages origin, a custom domain).
  */
  allowedOrigins?: FromEnv<E, readonly string[]>;
  /**
  Admit a mutation carrying neither `Origin` nor `Referer`. Off by default.
  */
  allowMissingOrigin?: boolean;
  /**
   * Paths **inside** `paths` that skip this guard (a session-authenticated surface that cross-origin
   * clients legitimately call). Same matcher semantics as `sensitivePaths`. The patterns are logged
   * once at startup so the loosening is visible. There is deliberately no way to switch the guard off.
   */
  exclude?: readonly PathMatcher[];
}

interface ContentTypePolicy {
  /**
  Where JSON mutations are enforced. Defaults to `['/user/*', '/api/*']`.
  */
  paths?: readonly string[];
  /**
  The accepted media types. Defaults to `['application/json']`; add `multipart/form-data` for uploads.
  */
  allowed?: readonly string[];
  /**
   * Paths **inside** `paths` that skip this guard (an XML or binary plane under a JSON prefix). Same
   * matcher semantics as `sensitivePaths`. The patterns are logged once at startup so the loosening is
   * visible. There is deliberately no way to switch the guard off.
   */
  exclude?: readonly PathMatcher[];
}

/**
 * Per-path body ceilings. The first rule whose `match` accepts the request path wins; `default`
 * applies to every other path.
 */
interface BodyLimitPolicy {
  default: number;
  paths: ReadonlyArray<{ match: PathMatcher; maxBytes: number }>;
}

interface HardeningOptions<E> {
  /**
  The methods the app answers. Defaults to {@link DEFAULT_ALLOWED_METHODS}.
  */
  methods?: readonly string[];
  /**
  The request body ceiling in bytes, declared or streamed. Defaults to 1 MiB. Pass `{ default, paths }` to
  give some paths (an upload route) a different ceiling; the first matching rule wins. Every ceiling is
  validated at construction, and the cap applies to bodies chanfana parses too.
  */
  maxBodyBytes?: number | BodyLimitPolicy;
  contentType?: ContentTypePolicy;
  origin?: OriginPolicy<E>;
}

function methodGuard(methods: readonly string[] = DEFAULT_ALLOWED_METHODS): MiddlewareHandler {
  return async (c, next): Promise<void> => {
    const rejection = checkMethod(c.req.method, methods);
    if (rejection) throw rejection;
    await next();
  };
}

function assertMaxBytes(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error(`Invalid maxBodyBytes: ${String(maxBytes)} (must be a positive integer)`);
  }
}

function capGuard(maxBytes: number): MiddlewareHandler {
  assertMaxBytes(maxBytes);
  const streamed = bodyLimit({
    maxSize: maxBytes,
    onError: (): never => {
      throw new PayloadTooLargeError();
    },
  });
  return async (c, next): Promise<Response | void> => {
    const rejection = checkContentLength(c.req.raw, maxBytes);
    if (rejection) throw rejection;
    return streamed(c, next);
  };
}

/**
 * The declared-length check first (cheap, no read), then Hono's streaming cap
 * for a chunked body that declares nothing. The streaming cap replaces the
 * request body, so a body chanfana parses afterwards is capped too.
 *
 * With a `{ default, paths }` policy the ceiling is chosen per request path.
 */
function bodyLimitGuard(limit: number | BodyLimitPolicy = DEFAULT_MAX_BODY_BYTES): MiddlewareHandler {
  if (typeof limit === 'number') return capGuard(limit);
  const fallback = capGuard(limit.default);
  const rules = limit.paths.map((rule) => ({ matches: sensitivePathMatcher(rule.match), guard: capGuard(rule.maxBytes) }));
  return async (c, next): Promise<Response | void> => {
    const rule = rules.find((entry) => entry.matches(c.req.path));
    return (rule?.guard ?? fallback)(c, next);
  };
}

/**
 * Skip `guard` on the paths `exclude` matches. Used for the guards' `exclude` option; the guard itself
 * stays unconditional everywhere else.
 */
function unlessExcluded(guard: MiddlewareHandler, exclude: readonly PathMatcher[] | undefined): MiddlewareHandler {
  if (exclude === undefined || exclude.length === 0) return guard;
  const excluded = sensitivePathMatcher(...exclude);
  return async (c, next): Promise<Response | void> => (excluded(c.req.path) ? next() : guard(c, next));
}

/**
A static, loggable form of a matcher: strings and regexes as written, a predicate as a placeholder.
*/
function describeMatchers(entries: readonly PathMatcher[]): string {
  return entries.map((entry) => (typeof entry === 'function' ? '[predicate]' : String(entry))).join(', ');
}

function contentTypeGuard(allowed?: readonly string[]): MiddlewareHandler {
  return async (c, next): Promise<void> => {
    const rejection = checkContentType(c.req.raw, allowed);
    if (rejection) throw rejection;
    await next();
  };
}

function originGuard<E extends object>(policy: OriginPolicy<E> = {}): MiddlewareHandler<{ Bindings: E }> {
  return async (c, next): Promise<void> => {
    const allowedOrigins = policy.allowedOrigins === undefined ? [] : resolveFromEnv(policy.allowedOrigins, c.env);
    const rejection = checkOrigin(c.req.raw, { allowedOrigins, allowMissingOrigin: policy.allowMissingOrigin });
    if (rejection) throw rejection;
    await next();
  };
}

export { bodyLimitGuard, contentTypeGuard, describeMatchers, methodGuard, originGuard, unlessExcluded };
export type { BodyLimitPolicy, ContentTypePolicy, HardeningOptions, OriginPolicy };
