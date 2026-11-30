/**
 * `createApiApp` — the family API worker's Hono + chanfana app, pre-wired.
 *
 * Every family worker hand-assembled the same stack in its constructor, and each
 * assembly had its own ordering bug: a limiter installed before auth (per-IP
 * buckets for an office NAT), security headers registered after a middleware
 * that returns early (no headers on the 401), no `onError` (a text 500 the SPA
 * cannot parse), a D1 session opened by mutating the shared `env`. The order is
 * the kit's now, and it is **closed**:
 *
 * | #  | Slot                    | Why here                                                         |
 * | -- | ----------------------- | ---------------------------------------------------------------- |
 * | 1  | request id + logger     | everything after can log and correlate                           |
 * | 2  | security headers        | wraps the rest, so a 401/404/500 leaves with them                |
 * | 3  | CORS (option)           | a preflight answers before any guard or auth                     |
 * | 4  | hardening               | method, body size, JSON content type, origin guard: cheap, no I/O |
 * | 5  | D1 bookmarks (option)   | auth's account lookup already reads through the session          |
 * | 6  | `ip` rate limits        | throttle before the auth step spends D1 on an anonymous caller   |
 * | 7  | `beforeAuth` hooks      | your middleware that must see the request unauthenticated        |
 * | 8  | auth surfaces           | `accessAuth` on `/user/*`, `apiKeyAuth` on `/api/*`, …           |
 * | 9  | `identity` rate limits  | keyed on the account, which only exists after 8                  |
 * | 10 | `afterAuth` hooks       | your middleware that needs the account (request scope, audit)    |
 * | 11 | `routes(app)`           | your routes                                                      |
 *
 * plus `onError` (the kit mapper → `{Exception:{Type,Message}}`), `notFound` (the
 * same envelope) and `/docs` + `/openapi.json` (option).
 */
import { fromHono } from 'chanfana';
import type { Contract, ContractEndpoints } from '@rexezuge/contracts';
import type { HonoOpenAPIRouterType, RouterOptions } from 'chanfana';
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { assertCorpPathsAreNotSensitive } from '../corp.ts';
import { assertPathRulesAreNotSensitive } from '../pathHeaders.ts';
import { inlineScriptHashes, securityHeaders, sensitivePathMatcher } from '../securityHeaders.ts';
import type { SecurityHeadersOptions, SensitivePath } from '../securityHeaders.ts';
import { d1Bookmarks } from './bookmarks.ts';
import { docsContentSecurityPolicy, isDocsPath } from './docs.ts';
import type { D1BookmarkOptions } from './bookmarks.ts';
import { createErrorHandler, createNotFoundHandler, ERROR_OPTIONS_KEY } from './errorHandler.ts';
import type { ErrorBoundaryOptions } from './errorHandler.ts';
import { bodyLimitGuard, contentTypeGuard, describeMatchers, methodGuard, originGuard, unlessExcluded } from './hardening.ts';
import type { HardeningOptions } from './hardening.ts';
import { perPathContentTypeGuard } from './contentTypePaths.ts';
import { MultipartRegistry, REGISTRIES } from './multipart.ts';
import { registerContract } from './contracts.ts';
import type { ContractHandlers } from './contracts.ts';
import { registerSecuritySchemes } from './securitySchemes.ts';
import type { DocsSecurity } from './securitySchemes.ts';
import { rateLimitRule } from './rateLimits.ts';
import type { RateLimitRule } from './rateLimits.ts';
import { consoleLogger, requestContext } from './requestContext.ts';
import type { RequestContextOptions } from './requestContext.ts';
import type { FamilyEnv } from './types.ts';

type ApiApp<E extends object, V extends object = object> = HonoOpenAPIRouterType<FamilyEnv<E, V>>;

type CorsOptions = NonNullable<Parameters<typeof cors>[0]>;

interface DocsOptions {
  /**
  Defaults to `/docs`.
  */
  url?: string;
  /**
  Defaults to `/openapi.json`.
  */
  openapiUrl?: string;
  /**
  The OpenAPI document's `info`.
  */
  info?: { title: string; version: string; description?: string };
  /**
   * The OpenAPI security schemes a contract endpoint's `auth` emits (documentation only; the auth middleware and the
   * contract's fail-closed `401` are unchanged). Defaults: `access` is `CloudflareAccess`, an apiKey in the
   * `Cf-Access-Jwt-Assertion` header; `apiKey` is `ApiKey`, an HTTP bearer token. Override a surface to say where
   * your key travels: schemes are alternatives, and an endpoint accepts any one.
   */
  security?: DocsSecurity;
}

interface ApiAppOptions<E extends object, V extends object = object> extends RequestContextOptions<E> {
  /**
   * The paths whose responses get `Cache-Control: no-store`, on **every** response for them: success, the IP
   * rate limiter's 429, the error envelope and a 404. Applied in the kit's own early middleware, which no hook
   * can bypass. Defaults to `['/user/', '/api/']`: both surfaces carry credentials or account data.
   *
   * Entries are `string | RegExp | ((path: string) => boolean)`. A string is an **exact** path (`'/generate-totp'`),
   * unless it ends in `/` or `/*`, which makes it a **prefix** (`'/user/'`, `'/user/*'`). Strings ending in `/`
   * were prefixes before exact matching existed and stay so; a bare `'/user'` is now the exact path, not
   * `/user/*`.
   */
  sensitivePaths?: readonly SensitivePath[];
  /**
   * The HTML Content-Security-Policy knobs. The default is `script-src 'self'`: **no inline script**. A shell that
   * carries one passes its hash (`scriptHashes: await inlineScriptHashes(html)`) or asks for a per-request
   * `scriptNonce` (published as `c.get('cspNonce')`). Neither can re-enable `'unsafe-inline'`.
   */
  securityHeaders?: SecurityHeadersOptions;
  /**
  Hono `cors()` options. Off unless given. `X-Request-Id` is always exposed.
  */
  cors?: CorsOptions;
  /**
  Tunes the hardening slot. The guards themselves are not optional.
  */
  hardening?: HardeningOptions<E>;
  /**
  Open a D1 session per request and round-trip its bookmark.
  */
  d1?: D1BookmarkOptions;
  /**
  Rate-limit rules; each rule's `key` decides its slot (6 or 9).
  */
  rateLimits?: readonly RateLimitRule<E>[];
  /**
   * The authenticated surfaces: a path pattern → its auth middleware, e.g.
   * `{ '/user/*': accessAuth({...}), '/api/*': apiKeyAuth({...}) }`.
   */
  auth?: Readonly<Record<string, MiddlewareHandler<FamilyEnv<E, V>>>>;
  /**
  Your middleware, at the two documented slots. Each entry mounts on `path` (default `*`).
  */
  hooks?: {
    beforeAuth?: readonly AppHook<E, V>[];
    afterAuth?: readonly AppHook<E, V>[];
  };
  /**
  Options for the error boundary (`dailyLimit`, `headers`, a surface `toResponse`) and `reportUnhandled`, the sink that receives the raw error of a 5xx.
  */
  errors?: ErrorBoundaryOptions;
  /**
  `/docs` and `/openapi.json`. Pass `false` to serve neither.
  */
  docs?: DocsOptions | false;
  /**
  Register your routes. Runs last, after every kit slot.

  The second argument carries the raw Hono instance (`{ hono }`) for what chanfana's router cannot
  express: custom verbs (`hono.on(['PROPFIND', 'MKCOL'], '/dav/*', handler)`), `all`, sub-app mounts. A
  route on it sits at the same position, after every guard, limiter and auth step, and inside the
  same error boundary. It is not in the OpenAPI document.
  */
  routes?: (app: ApiApp<E, V>, raw: RawRoutes<E, V>) => void;
}

interface RawRoutes<E extends object, V extends object = object> {
  hono: Hono<FamilyEnv<E, V>>;
  /**
   * `registerContract` already bound to this app: `routes: (app, { registerContract }) => registerContract(contract, handlers)`.
   * Its `E` and `V` come from `createApiApp<E, V>`'s own type arguments, never from inferring them back out of
   * `app`. Inference from `app` is what falls apart when chanfana's router type fails to resolve its `hono` import
   * (an install where pnpm did not hoist `hono`): `app` is then `any`, `E` and `V` fall to `object`, and every
   * handler's `c.env` loses its bindings. This one cannot.
   */
  registerContract<C extends ContractEndpoints>(contract: Contract<C>, handlers: ContractHandlers<C, E, V>): void;
}

type AppHook<E extends object, V extends object> =
  MiddlewareHandler<FamilyEnv<E, V>> | { path: string; handler: MiddlewareHandler<FamilyEnv<E, V>> };

const DEFAULT_ORIGIN_PATHS: readonly string[] = ['/user/*'];
const DEFAULT_CONTENT_TYPE_PATHS: readonly string[] = ['/user/*', '/api/*'];

function mountHooks<E extends object, V extends object>(hono: Hono<FamilyEnv<E, V>>, hooks: readonly AppHook<E, V>[] | undefined): void {
  for (const hook of hooks ?? []) {
    if (typeof hook === 'function') hono.use('*', hook);
    else hono.use(hook.path, hook.handler);
  }
}

function routerOptions(docs: DocsOptions | false | undefined): RouterOptions {
  if (docs === false) return { docs_url: null, openapi_url: null, redoc_url: null, raiseOnError: true };
  return {
    docs_url: docs?.url ?? '/docs',
    openapi_url: docs?.openapiUrl ?? '/openapi.json',
    redoc_url: null,
    raiseOnError: true,
    ...(docs?.info && { schema: { info: docs.info } }),
  };
}

/**
 * A guard's `exclude` is a loosening, so it is announced: once per app, as a static message listing the
 * configured patterns (never a request value).
 */
function logExcludedGuardPaths(hardening: HardeningOptions<never>): void {
  const logger = consoleLogger('startup');
  const contentType = hardening.contentType?.exclude ?? [];
  const origin = hardening.origin?.exclude ?? [];
  if (contentType.length > 0) logger.warn(`hardening.contentType.exclude: the content-type guard skips ${describeMatchers(contentType)}`);
  const emptyBody = hardening.contentType?.allowEmptyBody ?? [];
  if (emptyBody.length > 0) {
    logger.warn(`hardening.contentType.allowEmptyBody: the content-type guard admits an empty body on ${describeMatchers(emptyBody)}`);
  }
  const byPath = hardening.contentType?.allowByPath ?? [];
  if (byPath.length > 0) {
    logger.warn(
      `hardening.contentType.allowByPath: the content-type guard takes a per-path list on ${describeMatchers(byPath.map((rule) => rule.match))}`,
    );
  }
  if (origin.length > 0) logger.warn(`hardening.origin.exclude: the origin guard skips ${describeMatchers(origin)}`);
}

/**
 * Slots 1–5: identity of the request, headers, CORS, the guards, the session.
 */
function mountPlatform<E extends object, V extends object>(
  hono: Hono<FamilyEnv<E, V>>,
  options: ApiAppOptions<E, V>,
  multipart: MultipartRegistry,
): void {
  hono.use('*', requestContext<E, V>(options));
  hono.use('*', async (c, next) => {
    (c as unknown as Context).set(ERROR_OPTIONS_KEY, options.errors ?? {});
    await next();
  });
  const sensitive = options.sensitivePaths ?? ['/user/', '/api/'];
  assertCorpPathsAreNotSensitive(options.securityHeaders?.crossOriginResourcePolicy, sensitive);
  assertPathRulesAreNotSensitive(options.securityHeaders?.paths, sensitive);
  const headers = securityHeaders(sensitivePathMatcher(...sensitive), options.securityHeaders) as unknown as MiddlewareHandler;
  const docsUrl = options.docs === false ? null : (options.docs?.url ?? '/docs');
  hono.use('*', async (c, next) => {
    await headers(c, next);
    // Closed: the docs page (and only it) gets the policy that admits the
    // Swagger UI assets. Every other HTML response keeps the strict one.
    if (docsUrl !== null && isDocsPath(c.req.path, docsUrl) && (c.res.headers.get('content-type') ?? '').includes('text/html')) {
      // Hashed from the page about to be sent, so the one inline boot script runs without 'unsafe-inline'.
      c.header('Content-Security-Policy', docsContentSecurityPolicy(await inlineScriptHashes(await c.res.clone().text())));
    }
  });
  if (options.cors) {
    const exposeHeaders = [...new Set([...(options.cors.exposeHeaders ?? []), 'X-Request-Id'])];
    hono.use('*', cors({ ...options.cors, exposeHeaders }));
  }

  const hardening = options.hardening ?? {};
  hono.use('*', methodGuard(hardening.methods));
  hono.use('*', bodyLimitGuard<E>(hardening.maxBodyBytes));
  const byPath = hardening.contentType?.allowByPath ?? [];
  // A path a rule covers is guarded by the rule alone: the global guard steps aside so the two lists never both apply.
  const covered = byPath.map((rule) => rule.match);
  if (byPath.length > 0) hono.use('*', perPathContentTypeGuard(byPath, hardening.contentType?.allowEmptyBody, multipart));
  for (const path of hardening.contentType?.paths ?? DEFAULT_CONTENT_TYPE_PATHS) {
    hono.use(
      path,
      unlessExcluded(contentTypeGuard(hardening.contentType?.allowed, hardening.contentType?.allowEmptyBody, multipart), [
        ...(hardening.contentType?.exclude ?? []),
        ...covered,
      ]),
    );
  }
  for (const path of hardening.origin?.paths ?? DEFAULT_ORIGIN_PATHS) {
    hono.use(path, unlessExcluded(originGuard<E>(hardening.origin), hardening.origin?.exclude));
  }
  logExcludedGuardPaths(hardening);

  if (options.d1) {
    for (const path of options.d1.paths ?? ['*']) hono.use(path, d1Bookmarks<E>(options.d1));
  }
}

/**
 * Build the app. The returned value is the chanfana router: register routes on
 * it (or in `routes`), and hand `app.fetch` the request from your entrypoint's
 * `onRequest`.
 */
function createApiApp<E extends object, V extends object = object>(options: ApiAppOptions<E, V> = {}): ApiApp<E, V> {
  const hono = new Hono<FamilyEnv<E, V>>();
  hono.onError(createErrorHandler(options.errors));
  hono.notFound(createNotFoundHandler(options.errors));

  const multipart = new MultipartRegistry();
  mountPlatform(hono, options, multipart);

  const rules = options.rateLimits ?? [];
  const ipRules = rules.filter((entry) => entry.key === 'ip');
  const identityRules = rules.filter((entry) => entry.key !== 'ip');
  for (const rule of ipRules) hono.use(rule.path, rateLimitRule<E>(rule));
  mountHooks(hono, options.hooks?.beforeAuth);
  for (const [path, middleware] of Object.entries(options.auth ?? {})) hono.use(path, middleware);
  for (const rule of identityRules) hono.use(rule.path, rateLimitRule<E>(rule));
  mountHooks(hono, options.hooks?.afterAuth);

  const app = fromHono(hono, routerOptions(options.docs)) as ApiApp<E, V>;
  REGISTRIES.set(app, multipart);
  registerSecuritySchemes(app, options.docs);
  options.routes?.(app, { hono, registerContract: (contract, handlers) => registerContract(app, contract, handlers) });
  return app;
}

export { ERROR_OPTIONS_KEY } from './errorHandler.ts';
export { createApiApp };
export type { ApiApp, ApiAppOptions, AppHook, RawRoutes, CorsOptions, DocsOptions };
