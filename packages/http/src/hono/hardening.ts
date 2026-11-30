/**
 * The request-hardening middleware: the Hono form of `../requestGuards.ts`.
 *
 * Converged from `apps/api/src/middleware/HttpHardening.ts` (Mail-Bee, Mail-Meow,
 * Mail-Otter, Pigeongram), AWS-AccessBridge's `RequestGuards.ts`, Image-Host's
 * `csrfProtectionHandler` and Pigeongram's `session/origin.ts`. Each guard
 * **answers** its `ServiceError` through the error boundary (`respondWithError`,
 * with the app's mapper options) instead of throwing it, so the rejection leaves in
 * the same envelope as every other failure, and the outer middleware (security headers,
 * request id) still decorates it once `next()` returns. Throwing would be equivalent
 * to Hono, but it hands the runtime a rejected promise, and workerd reports one
 * eagerly as an unhandled rejection even though `app.onError` answers it a tick later.
 */
import type { Context, MiddlewareHandler } from 'hono';
import { InternalServerError, PayloadTooLargeError } from '@rexezuge/errors';
import {
  isMutatingMethod,
  checkContentLength,
  checkContentType,
  checkMethod,
  checkOrigin,
  DEFAULT_ALLOWED_METHODS,
  DEFAULT_MAX_BODY_BYTES,
} from '../requestGuards.ts';
import { sensitivePathMatcher } from '../securityHeaders.ts';
import type { PathMatcher } from '../securityHeaders.ts';
import { answerRejection } from './errorHandler.ts';
import type { ContentTypePathRule } from './contentTypePaths.ts';
import type { MultipartRegistry } from './multipart.ts';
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
  /**
   * Per-path allow-lists: `[{ match, allow: ['application/x-git-upload-pack-request'] }]`. On a matching path
   * **exactly** those types are accepted, and not `allowed`, so a non-JSON endpoint (git smart-HTTP) is guarded
   * rather than excluded; **prefer this over `exclude`**. Applies wherever `match` matches, inside `paths` or not.
   * No wildcards, no empty list (both throw at construction); the first matching rule wins, a path in both a rule and
   * `exclude` is still guarded by the rule, and a registered multipart contract route wins over a rule. Named
   * `allowByPath` because `paths` already says where the guard runs.
   */
  allowByPath?: readonly ContentTypePathRule[];
  /**
   * Paths **inside** `paths` where a request with **no body** passes whatever its `Content-Type` (Microsoft Graph's
   * subscription handshake is an empty `POST` declaring `text/plain`). Narrower than `exclude`: the guard still
   * runs there, and any non-empty body is checked against `allowed` exactly as elsewhere. Emptiness is established
   * from the stream, never from the headers alone: `Content-Length: 0` or no `Content-Length` makes the guard read
   * the first chunk, and a body that turns out to be non-empty is checked (fail closed). Off everywhere by default;
   * the patterns are logged once at startup.
   */
  allowEmptyBody?: readonly PathMatcher[];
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

  A function `(env) => number | { default, paths }` resolves the ceiling from the request's bindings (a
  `MAX_BODY_BYTES` var), once per request, so the app can be built at module scope. A resolved value is validated
  every time (a positive safe integer, or a well-formed policy); an invalid one, or a resolver that throws, **fails
  closed**: the request is refused with the 500 envelope, never admitted uncapped.
  */
  maxBodyBytes?: FromEnv<E, number | BodyLimitPolicy>;
  contentType?: ContentTypePolicy;
  origin?: OriginPolicy<E>;
}

/**
 * Release a request body the guard is not going to read. A rejected request leaves its body stream unconsumed (or,
 * for the streaming cap, half-read behind a locked reader); under workerd that dangling stream is torn down after the
 * response is sent and its teardown surfaces as an unhandled rejection, although the right envelope was already
 * answered. Cancelling it ourselves, and swallowing the cancel's own rejection, settles the promise on our side.
 */
function discardBody(request: Request): void {
  const body = request.body;
  if (body === null || body.locked) return;
  // `cancel()` rejects on an already-closed or errored stream (never throws synchronously): nothing is left to release.
  body.cancel().catch(() => {});
}

/**
 * Cancel a reader the guard has already read from, tolerating a stream that is closed, errored or detached.
 *
 * It yields one timer tick first. Under Node's undici a `FormData` body is produced by a `pull()` that is still
 * awaiting its next part when the guard stops reading; cancelling at that instant closes the stream under it, and
 * its `enqueue` then throws "ReadableStream is already closed" as an unhandled rejection that no caller can catch.
 * One tick lets the pending pull land first. workerd is unaffected and pays a sub-millisecond on a rejection only.
 */
async function releaseReader(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await reader.cancel();
  } catch {
    // Already closed, errored or released: the stream is as released as it will get.
  }
}

/**
 * Answer a rejection: release the body, then respond through the error boundary. Never throws, so no guard path
 * produces a rejected promise.
 */
function reject(c: Context, request: Request, error: Error): Response {
  discardBody(request);
  return answerRejection(c, error);
}

function methodGuard(methods: readonly string[] = DEFAULT_ALLOWED_METHODS): MiddlewareHandler {
  return async (c, next): Promise<Response | void> => {
    const rejection = checkMethod(c.req.method, methods);
    if (rejection) return reject(c, c.req.raw, rejection);
    await next();
  };
}

function validMaxBytes(maxBytes: unknown): maxBytes is number {
  return typeof maxBytes === 'number' && Number.isSafeInteger(maxBytes) && maxBytes > 0;
}

function assertMaxBytes(maxBytes: number): void {
  if (!validMaxBytes(maxBytes)) {
    throw new Error(`Invalid maxBodyBytes: ${String(maxBytes)} (must be a positive integer)`);
  }
}

/**
 * Throw unless `limit` is a positive safe integer or a well-formed per-path policy. The one validator behind both
 * the construction check and the per-request check of a resolved value.
 */
function assertBodyLimit(limit: unknown): asserts limit is number | BodyLimitPolicy {
  if (typeof limit === 'number') {
    assertMaxBytes(limit);
    return;
  }
  const policy = limit as Partial<BodyLimitPolicy> | null;
  if (typeof policy !== 'object' || policy === null || !Array.isArray(policy.paths)) {
    throw new Error('Invalid maxBodyBytes: expected a positive integer or { default, paths }');
  }
  assertMaxBytes(policy.default as number);
  for (const rule of policy.paths) assertMaxBytes((rule as { maxBytes: number } | undefined)?.maxBytes as number);
}

function capGuard(maxBytes: number): MiddlewareHandler {
  assertMaxBytes(maxBytes);
  return async (c, next): Promise<Response | void> => {
    const request = c.req.raw;
    const rejection = checkContentLength(request, maxBytes);
    if (rejection) return reject(c, request, rejection);
    // A declared length within the ceiling is trusted only without `Transfer-Encoding`; otherwise the stream is
    // counted. The body is buffered and replaced, so a body parsed later is capped too.
    if (request.body === null || (request.headers.has('content-length') && !request.headers.has('transfer-encoding'))) {
      await next();
      return;
    }
    // A body already locked or consumed upstream cannot be read here, and nothing downstream can read it either:
    // there is no byte left for the cap to count (the declared length was checked above).
    if (request.body.locked || request.bodyUsed) {
      await next();
      return;
    }
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await releaseReader(reader);
        return answerRejection(c, new PayloadTooLargeError());
      }
      chunks.push(value);
    }
    c.req.raw = new Request(request, {
      body: new ReadableStream({
        start(controller): void {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);
    await next();
  };
}

/**
 * Pick the ceiling for one request path from a validated limit.
 */
function ceilingFor(limit: number | BodyLimitPolicy, path: string): number {
  if (typeof limit === 'number') return limit;
  const rule = limit.paths.find((entry) => sensitivePathMatcher(entry.match)(path));
  return rule?.maxBytes ?? limit.default;
}

/**
 * The declared-length check first (cheap, no read), then Hono's streaming cap
 * for a chunked body that declares nothing. The streaming cap replaces the
 * request body, so a body chanfana parses afterwards is capped too.
 *
 * With a `{ default, paths }` policy the ceiling is chosen per request path. With a resolver the whole limit is
 * resolved from `c.env` per request; whatever it answers is validated, and anything invalid is a 500 (fail
 * closed), never an uncapped body.
 */
function bodyLimitGuard<E extends object = object>(
  limit: FromEnv<E, number | BodyLimitPolicy> = DEFAULT_MAX_BODY_BYTES,
): MiddlewareHandler {
  if (typeof limit !== 'function') {
    assertBodyLimit(limit);
    return async (c, next): Promise<Response | void> => capGuard(ceilingFor(limit, c.req.path))(c, next);
  }
  return async (c, next): Promise<Response | void> => {
    let resolved: number | BodyLimitPolicy;
    try {
      resolved = limit((c as unknown as Context<{ Bindings: E }>).env);
      assertBodyLimit(resolved);
    } catch {
      // A static message: the resolved value is configuration, but a throwing resolver's message is not ours to echo.
      (c.get('logger') as { error?: (...args: unknown[]) => void } | undefined)?.error?.(
        'hardening.maxBodyBytes resolved to an invalid value; refusing the request',
      );
      discardBody(c.req.raw);
      return answerRejection(c, new InternalServerError());
    }
    return await capGuard(ceilingFor(resolved, c.req.path))(c, next);
  };
}

/**
 * Skip `guard` on the paths `exclude` matches. Used for the guards' `exclude` option; the guard itself
 * stays unconditional everywhere else.
 */
function unlessExcluded(guard: MiddlewareHandler, exclude: readonly PathMatcher[] | undefined): MiddlewareHandler {
  if (exclude === undefined || exclude.length === 0) return guard;
  const excluded = sensitivePathMatcher(...exclude);
  return async (c, next): Promise<Response | void> => {
    if (excluded(c.req.path)) return await next();
    return await guard(c, next);
  };
}

/**
A static, loggable form of a matcher: strings and regexes as written, a predicate as a placeholder.
*/
function describeMatchers(entries: readonly PathMatcher[]): string {
  return entries.map((entry) => (typeof entry === 'function' ? '[predicate]' : String(entry))).join(', ');
}

/**
 * Read ahead to the first chunk to learn whether a body is really empty. Returns the request to keep using: the
 * original when empty (its body released), or one whose body replays the chunk and the rest of the stream.
 */
async function peekBody(request: Request): Promise<{ empty: boolean; request: Request; release: () => void }> {
  if (request.body === null) return { empty: true, request, release: (): void => undefined };
  const reader = request.body.getReader();
  let first = await reader.read();
  // A zero-length chunk is not data; skip to the first byte or the end.
  while (!first.done && first.value.byteLength === 0) first = await reader.read();
  const release = (): void => void releaseReader(reader);
  if (first.done) return { empty: true, request, release };
  const head = first.value;
  const replay = new ReadableStream<Uint8Array>({
    start(controller): void {
      controller.enqueue(head);
    },
    async pull(controller): Promise<void> {
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel: (reason): Promise<void> => reader.cancel(reason),
  });
  return { empty: false, request: new Request(request, { body: replay, duplex: 'half' } as RequestInit), release };
}

const MULTIPART_ONLY: readonly string[] = ['multipart/form-data'];

/**
 * The content-type guard. `multipart` is the kit's own registry of the contract endpoints that declared a
 * `multipart/form-data` body: on exactly those method + path pairs the guard accepts that type and no other, whatever
 * `allowed` says, and every other route keeps `allowed`. It is wired by `createApiApp`; there is nothing to configure.
 */
function contentTypeGuard(
  allowed?: readonly string[],
  allowEmptyBody?: readonly PathMatcher[],
  multipart?: MultipartRegistry,
): MiddlewareHandler {
  const emptyOk = allowEmptyBody === undefined || allowEmptyBody.length === 0 ? null : sensitivePathMatcher(...allowEmptyBody);
  return async (c, next): Promise<Response | void> => {
    let request = c.req.raw;
    let release: (() => void) | null = null;
    if (emptyOk?.(c.req.path) === true && isMutatingMethod(request.method)) {
      const declared = request.headers.get('content-length')?.trim();
      // A declared positive length is a body: no peek, the normal check applies.
      if (declared === undefined || declared === '0') {
        const peeked = await peekBody(request);
        if (peeked.empty) {
          await next();
          return;
        }
        // The header said empty and the stream says otherwise: drop the claim so the check below treats the
        // body as the body it is.
        const headers = new Headers(peeked.request.headers);
        headers.delete('content-length');
        request = new Request(peeked.request, { headers });
        release = peeked.release;
        c.req.raw = request;
      }
    }
    const accepted = multipart?.admits(request.method, c.req.path) === true ? MULTIPART_ONLY : allowed;
    const rejection = checkContentType(request, accepted);
    if (rejection) {
      release?.();
      return reject(c, request, rejection);
    }
    await next();
  };
}

function originGuard<E extends object>(policy: OriginPolicy<E> = {}): MiddlewareHandler<{ Bindings: E }> {
  return async (c, next): Promise<Response | void> => {
    const allowedOrigins = policy.allowedOrigins === undefined ? [] : resolveFromEnv(policy.allowedOrigins, c.env);
    const rejection = checkOrigin(c.req.raw, { allowedOrigins, allowMissingOrigin: policy.allowMissingOrigin });
    if (rejection) return reject(c, c.req.raw, rejection);
    await next();
  };
}

export { bodyLimitGuard, contentTypeGuard, describeMatchers, methodGuard, originGuard, unlessExcluded };
export type { BodyLimitPolicy, ContentTypePolicy, HardeningOptions, OriginPolicy };
