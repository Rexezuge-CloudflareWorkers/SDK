# `@rexezuge/http`

The family's HTTP layer: Hono middleware, route bases, Cloudflare Access auth,
and error→response mapping.

## Why this package exists

Eight other packages in the kit are framework-free on purpose, and that is what
lets a repo adopt `shared` / `errors` / `runtime` without adopting a web
framework. The pieces in here cannot be framework-free — they are Hono- and
chanfana-shaped — and the zero-dependency rule silently prevented the fix while
four repos each shipped four copies.

So this is the one package that is framework-shaped, deliberately. Nothing in the
other eight imports it, so a repo that wants the framework-free core can keep
taking only that.

It has two entry points:

- **`@rexezuge/http`** (the root barrel) is **framework-free**. Every entry point
  takes a structural context type (see below), so a bare-`Request` dispatcher (a
  Durable Object, a route-table loop) can use it without Hono installed.
- **`@rexezuge/http/hono`** is the Hono + chanfana app kernel: `createApiApp`,
  `FamilyRoute`, `accessAuth` / `apiKeyAuth` and the hardening middleware.
  Everything that imports `hono` or `chanfana` lives here, and nowhere else.

`zod` (`^4.4.3`) is an optional peer too, so the app's single copy is the one `chanfana` and the contracts share (a second copy means duplicate module state: schemas from one fail `instanceof` checks in the other). `hono` and `chanfana` are **optional peer dependencies**: not needed for the root
barrel, **required if you import `@rexezuge/http/hono`**. The app brings its own
copy, and this package never pins or duplicates it. The only third-party runtime
dependency is `jose` (Cloudflare Access JWT verification).

## What converged here

| Module            | From                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `rateLimit`       | Edge-Sonic's — the copy that fixed the per-request sweep, the resolver `max`, and the `Retry-After` header    |
| `securityHeaders` | Four byte-identical copies, with the `no-store` predicate made a **required** argument                        |
| `accessAuth`      | Edge-Sonic's — the copy that replaced a `ctx.access` branch that could never execute                          |
| `ErrorMapper`     | Edge-Sonic's — split by surface, not by convenience                                                           |
| `routeBase`       | All three incompatible shapes, with their shared parts converged                                              |
| `requestGuards`   | `HttpHardening.ts` ×4, AWS-AccessBridge `RequestGuards.ts`, Image-Host's CSRF guard, Pigeongram's `origin.ts` |
| `openApiErrors`   | AWS-AccessBridge's `exceptionResponses.ts`                                                                    |
| `/hono`           | Each API worker's constructor stack, the seven `IBaseRoute.ts` copies, the `userAuthentication` middleware    |
| `/hono` contracts | One route class plus a hand-copied `apps/web/src/types.ts` entry per endpoint                                 |

## The three decisions worth knowing

**`rateLimit`'s `max` may be a resolver.** The route table is built once in the
worker constructor, where `env` does not exist. Reading a `*_RATE_LIMIT` var
there produces a module-level constant wearing a variable's name — which is how
one repo shipped a declared, validated, templated variable that the limiter never
read. A resolver is evaluated per request instead. An unusable resolver **fails
open**, because a broken one would otherwise silently turn the limiter off.

**The sweep is time-triggered, the cap is not.** The bucket cap is enforced on
every request, because memory grows whether or not a sweep runs. The expiry
sweep runs at most once per 30s, because its cost was previously paid by every
caller rather than by the one who filled the map — which made a rate limiter a
denial-of-service vector against itself.

**`securityHeaders` requires its `no-store` predicate.** One repo shipped
`startsWith('/user/')` against a worker that serves no `/user/` route, so the
predicate could never return `true` and `Cache-Control: no-store` was never
applied to anything. A predicate copied from another router's route table is not
a conservative default; it is an unconditional no-op. Passing it is required so
the compiler asks.

## Usage

```ts
import { rateLimit, securityHeaders, sensitivePaths, createRouteHandler } from '@rexezuge/http';

const app = new Hono();

app.use('*', securityHeaders(sensitivePaths('/user', '/internal')));
app.use('/user/*', userAuthentication());
// After auth: the limiter prefers the resolved identity over the client address.
app.use('/user/*', rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'user' }));

const listVolumes = createRouteHandler(async (c) => c.json(await scope.get(Tokens.VolumeDAO).list()));
```

A surface with its own wire envelope (Subsonic, CalDAV) supplies `onThrottled`
and `toResponse`; everything else gets the canonical `{Exception:{Type,Message}}`
dialect every SPA in the family decodes.

## `@rexezuge/http/hono`: the app kernel

A complete API worker. The entrypoint extends `AbstractEntrypointWorker`; its
`onRequest` delegates to the app `createApiApp` built once in the constructor.

```ts
import { AbstractEntrypointWorker, createLogger } from '@rexezuge/runtime';
import { isD1DailyLimitError, openSession, readBookmark, withBookmark } from '@rexezuge/d1';
import { errorResponses } from '@rexezuge/http';
import { accessAuth, apiKeyAuth, createApiApp, FamilyRoute } from '@rexezuge/http/hono';
import type { ApiApp, FamilyContext, RouteResult } from '@rexezuge/http/hono';
import { contentJson } from 'chanfana';
import type { ValidatedData } from 'chanfana';
import { z } from 'zod';

const RenameVolume = {
  request: { params: z.object({ id: z.string() }), body: contentJson(z.object({ name: z.string().min(1) })) },
  responses: { '200': { description: 'Renamed' }, ...errorResponses({ 400: 'Invalid name', 404: 'No such volume' }) },
};

class RenameVolumeRoute extends FamilyRoute<typeof RenameVolume, Env> {
  public override schema = RenameVolume;

  protected async handleRequest(input: ValidatedData<typeof RenameVolume>, c: FamilyContext<Env>): Promise<RouteResult<{ id: string }>> {
    await new VolumeDAO(c.env.DB).rename(c.get('AuthenticatedUserId'), input.params.id, input.body.name);
    return { id: input.params.id };
  }
}

class ApiWorker extends AbstractEntrypointWorker {
  private readonly app: ApiApp<Env> = createApiApp<Env>({
    logger: (env) => createLogger('api', 'Owner/Repo', env),
    d1: { binding: 'DB', bookmarks: { openSession, readBookmark, withBookmark } },
    errors: { dailyLimit: isD1DailyLimitError },
    auth: {
      '/user/*': accessAuth<Env>({
        teamDomain: (env) => env.TEAM_DOMAIN,
        policyAud: (env) => env.POLICY_AUD,
        devBypass: (env) => ({ allowed: env.DEV_AUTH_EMAIL !== undefined, email: env.DEV_AUTH_EMAIL }),
        resolveUserId: (email, c) => new UserIdentityService(deps(c.env)).resolveAccountId(email),
      }),
      '/api/*': apiKeyAuth<Env>({ verify: (c) => new PatService(c.env).principalFor(c.req.header('Authorization')) }),
    },
    rateLimits: [
      { path: '/api/*', keyPrefix: 'api', windowMs: 60_000, max: 120, key: 'ip', binding: (env) => env.API_RATE_LIMITER },
      { path: '/user/*', keyPrefix: 'user', windowMs: 60_000, max: 300 },
    ],
    routes: (app) => {
      app.put('/user/volumes/:id', RenameVolumeRoute);
    },
  });

  protected onRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return Promise.resolve(this.app.fetch(request, env, ctx));
  }
}

export default ApiWorker;
```

### The fixed order (closed)

| #   | Slot                    | Notes                                                                                 |
| --- | ----------------------- | ------------------------------------------------------------------------------------- |
| 1   | request id + logger     | `X-Request-Id` on every response; `c.get('logger')`                                   |
| 2   | security headers        | wraps everything, so a 401/404/429/500 carries them; `sensitivePaths` get `no-store`  |
| 3   | CORS                    | only with `cors`; `X-Request-Id` always exposed                                       |
| 4   | hardening               | method allow-list (405), body ceiling (413), JSON mutations (415), origin guard (403) |
| 5   | D1 bookmarks            | `env[binding]` becomes the session for the rest of the chain                          |
| 6   | `key: 'ip'` rate limits | before auth, so the auth step itself is throttled                                     |
| 7   | `beforeAuth` hooks      | yours                                                                                 |
| 8   | auth surfaces           | `accessAuth` (Access, `email_verified` always enforced), `apiKeyAuth` (a port)        |
| 9   | identity rate limits    | keyed on the account; native `ratelimits` binding when configured                     |
| 10  | `afterAuth` hooks       | yours: request scope, audit                                                           |
| 11  | `routes(app)`           | yours                                                                                 |

The origin guard treats a WebSocket upgrade (any request with `Upgrade: websocket`, whatever its method) as a mutation:
the same origin rules apply and it fails closed with no `Origin`/`Referer`, because CORS does not cover a socket
handshake (cross-site WebSocket hijacking). `checkOrigin` and the new `isWebSocketUpgrade` export carry the same rule.
Only paths under `hardening.origin.paths` (default `/user/*`) are guarded.

The hardening guards (method, body size, content type, origin) do not throw: they answer
a rejection directly through the same boundary (`respondWithError`, with your `errors`
options), so the envelope, log line, `Allow` and `Retry-After` are identical and the
security headers and request id still apply. No rejected promise is created, which
matters under workerd (vitest-pool-workers), where one is reported as an unhandled
rejection even though `onError` answers it. Anything else that throws — a route, an
auth surface, a hook — reaches `app.onError`, which
maps it through the kit mapper to the `{Exception:{Type,Message}}` envelope: 4xx
messages kept, 5xx masked, zod/chanfana validation → 400, a retryable
`DatabaseError` → 503, a spent D1 allowance → 503 + `Retry-After`. The log line
is a static message with `type`, `status`, `requestId`, `method`, the route pattern (`/user/:id`, not the URL), the error's class name (`errorName`) and,
for a `ServiceError`, its catalog `errorCode`, each passed as its own `key=value` string argument (so a logger in strict redaction mode, which blanks every object argument, still shows the status and type) — never the caught value, its message or its stack. An app that ships to a log sink it controls gets the raw error of
every 5xx through `errors.reportUnhandled(error, { status, requestId, method, route })` (the open door; a sink that throws is swallowed).
An unmatched path is the `404 NotFound` envelope. `/docs` and `/openapi.json` are
served unless `docs: false`. The docs page, and only that path, gets the strict HTML policy plus the exact
Swagger UI asset directory chanfana loads (`cdn.jsdelivr.net/npm/swagger-ui-dist@<version>/`), with the page's one inline boot
script admitted by its `'sha256-…'` hash (computed from the page about to be sent), not by `'unsafe-inline'`.
That policy is closed. There is no option to widen the CSP for your own pages.

### The default request logger redacts

When `logger` is not given, `c.get('logger')` is a console logger prefixed with the request id whose every argument goes through
the shared redactor (`createLogRedactor` from `@rexezuge/shared`, the core behind `@rexezuge/runtime`'s `redactingSink`): sensitive keys
(`authorization`, `cookie`, `token`, `secret`, ...) and value patterns (`Bearer`, JWTs, AWS key ids, `sk-` keys) become `[REDACTED]`,
cycles and size are capped and nothing throws. There is no raw mode; to use your own sink pass `logger`
(`(env) => createLogger('api', 'Owner/Repo', env)` from `@rexezuge/runtime`, redacting by default).

**Level floor.** The default logger, in both the bare form and the `{ redaction }` form, honours `LOG_LEVEL` exactly like
`createLogger`: `env.LOG_LEVEL`, then `process.env.LOG_LEVEL`, then `info`, and an unknown value is `info`. `createApiApp` is built once with no
`env`, so the level is read from the request's `env` on each emit (the same `env` a `logger: (env, id) => ...` factory receives), not at
construction. It does not see `@rexezuge/runtime`'s process-wide `setLogLevel`; an app that uses that passes `logger` with `createLogger`.

**Strict mode for an API that relays user content.** `logger` also takes `{ redaction }` in place of a factory:
`createApiApp({ logger: { redaction: { mode: 'strict' } } })` makes the default logger an allowlist. Every argument that is not a primitive becomes
`'[redacted object]'`, an `Error` becomes `[Name]`, and strings still go through key/pattern redaction. `redaction` also takes extra `keys` and
`patterns` in the default mode. Strict mode cannot be combined with `maxDepth`/`maxEntries`; the app throws at construction. For your own logger use
`createLogger(…, env, { redaction: { mode: 'strict' } })` from `@rexezuge/runtime`.

### Content-Security-Policy for the HTML shell

The default HTML policy is `script-src 'self'`: **no inline script** (it used to carry `'unsafe-inline'`; see the
changeset's behaviour changes). A Vite shell whose only script is `<script type="module" src="/assets/…">` needs nothing.
A shell that does carry an inline script has two ways in, both through `createApiApp({ securityHeaders })` (or the
`securityHeaders(isSensitive, options)` middleware):

```ts
import { inlineScriptHashes } from '@rexezuge/http';

createApiApp<Env>({
  // 1. A static inline script: hash the built shell once.
  securityHeaders: { scriptHashes: await inlineScriptHashes(SPA_HTML) },
  // 2. A dynamic one: a fresh 128-bit nonce per request, published as c.get('cspNonce') for your handler to stamp on <script nonce>.
  // securityHeaders: { scriptNonce: true },
});
```

Only `sha256/384/512` hashes are accepted (anything else throws at construction), and there is no option, here or anywhere,
that re-enables `'unsafe-inline'`, `'unsafe-eval'`, a host or `'strict-dynamic'` for scripts. `style-src` keeps
`'unsafe-inline'`: inline style cannot execute code, injected CSS has no outbound channel under `default-src 'self'`, and
the SPA stack (Tailwind, component libraries that inject `<style>`) breaks without it. An app known to ship its CSS as
files opts into `securityHeaders: { strictStyles: true }` for `style-src 'self'`. `rexezuge spa-shell verify` warns when
the built shell carries an inline script.

`FamilyVariables` is the typed context: `AuthenticatedUserEmailAddress`,
`AuthenticatedUserId`, `requestId`, `logger`. Add your own with the second type
parameter: `createApiApp<Env, { RequestScope: Scope }>()`.

### `sensitivePaths`

`createApiApp({ sensitivePaths })` takes entries of `string | RegExp | ((path: string) => boolean)`; a response whose path matches any of them gets
`Cache-Control: no-store`. The default is `['/user/', '/api/']`.

| Entry                        | Matches                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------- |
| `'/generate-totp'`           | that path **exactly** (and its one trailing-slash form), nothing under it       |
| `'/user/'`                   | the **prefix**: everything under `/user/` (a string ending in `/` always was)   |
| `'/user/*'`                  | the prefix, and `/user` itself                                                  |
| `/^\/r-\d+$/`, `(path) => …` | whatever the RegExp or predicate says (a global/sticky RegExp is safe to reuse) |

Migration: a bare `'/user'` (no trailing slash) used to mean the prefix `/user/`; it is now the exact path. Write `'/user/'` or `'/user/*'` to keep the prefix.
`no-store` is applied in the kit's own early middleware, so it also covers the IP limiter's `429`, the error envelope, a `404`, a hardening `405/413/415`
and a throwing `beforeAuth` hook; no hook can bypass it. The low-level `sensitivePaths(...prefixes)` helper keeps its prefix-only meaning;
`sensitivePathMatcher(...entries)` is the `createApiApp` semantics for your own `securityHeaders(...)` wiring.

### `FamilyRoute`

The converged chanfana route base. `handle()` is `@final`: it validates through
the route's own `schema` (`getValidatedData`), calls `handleRequest(input, c)`,
and shapes the result (a `Response` passes through, `null` is `204`, anything
else is JSON). A failure goes through the same mapper as `onError`. A subclass
that redeclares `handle` or `execute` is **refused at registration**
(`assertFinalMembers` from `@rexezuge/shared`): chanfana constructs each route
once when it is registered.

### Contracts: `registerContract` / `routeFromEndpoint`

An endpoint from `@rexezuge/contracts` becomes a `FamilyRoute` whose chanfana
schema is derived from it: request `params`/`query`/`body`, the declared success
status (`200` by default; `status: 201 | 202 | 203` is answered and documented, and
the handler's JSON/text body is sent with it) with the response schema (or `204`
for `response: null`, which never has a body), and every documented error as
the `{Exception}` envelope via `errorResponses`. The SPA calls the same object
through `@rexezuge/web`'s `createContractClient`.

```ts
import { registerContract } from '@rexezuge/http/hono';
import { itemsContract } from '@my-repo/contracts';

createApiApp<Env>({
  routes: (app) =>
    registerContract(app, itemsContract, {
      getItem: async ({ params }, c) => new ItemDAO(c.env.DB).get(c.get('AuthenticatedUserId'), params.id),
      renameItem: async ({ params, body }, c) => (await new ItemDAO(c.env.DB).rename(params.id, body.name), null),
    }),
});
```

- The handler map must name exactly the contract's endpoints. A missing key is a
  compile error, and a missing or unknown key also throws at startup.
- The handler gets the validated zod **output** and returns the response's zod
  **input**, `null`, or a `Response` of its own: the value itself or a promise of it
  (`MaybePromise`), so a handler with nothing to await need not be `async`.
- **Fail-closed auth:** an `access`/`apiKey` endpoint answers `401` when no auth
  middleware set `AuthenticatedUserId` on its path. An `apiKey` endpoint is also satisfied by a verified key with no
  user (`AuthenticatedKeyId`, from `apiKeyAuth`'s key principal); an `access` endpoint always needs the user.
- **`E` and `V` reach the handlers.** `registerContract(app, …)` infers them from `app`. Prefer the second argument of
  `routes`, which is the same function already bound to `createApiApp<E, V>`'s own type arguments:
  `routes: (_app, { registerContract }) => registerContract(contract, handlers)`. The bound form cannot lose them.
  The inferred form can: when chanfana's router type cannot resolve its `hono` import (chanfana does not declare `hono`
  as a dependency, so an install that does not hoist it, such as a low-memory or `hoist=false` pnpm install, gets that),
  `app` is `any`, `E` and `V` fall to `object` and `c.env` loses its bindings. Hoist `hono`
  (`public-hoist-pattern[]=hono`, or `packageExtensions` giving `chanfana` a `hono` peer) to fix the rest of the typing too.
- **OpenAPI `security`:** an `access`/`apiKey` endpoint's `auth` emits `security` and `createApiApp` registers the
  matching `components.securitySchemes` (a `public` endpoint emits none). Defaults: `access` is `CloudflareAccess`, an
  `apiKey` scheme in the `Cf-Access-Jwt-Assertion` header (what `accessAuth` reads); `apiKey` is `ApiKey`, an HTTP
  bearer token. `docs.security` replaces a surface's schemes by name; they are alternatives, and an endpoint accepts
  any one. This documents the call and drives Swagger UI's Authorize button; it never replaces the fail-closed `401`.
  A hand-written route can reference the same names in its own `security`.

  ```ts
  createApiApp<Env>({
    docs: {
      info: { title: 'My API', version: '1' },
      security: {
        access: {
          CloudflareAccess: { type: 'apiKey', in: 'header', name: 'Cf-Access-Jwt-Assertion' },
          CloudflareAccessCookie: { type: 'apiKey', in: 'cookie', name: 'CF_Authorization' },
        },
        // OpenAPI cannot put an apiKey in a path segment: document the :api_key path parameter itself and say so.
        apiKey: {
          ApiKeyInPath: { type: 'apiKey', in: 'header', name: 'X-Api-Key', description: 'The key is the api_key path segment.' },
        },
      },
    },
    routes: (app) => registerContract(app, contract, handlers),
  });
  ```

- `http` depends on `contracts` (framework-free, zod as types only). The adapter
  is in `/hono` because it needs chanfana, so the root barrel stays
  framework-free and the layer order stays `contracts` → `http` → `web`.

## Extending

| You want                                             | Door                                                                                                                                                      |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your own routes                                      | `routes(app)`, or register on the returned app; `FamilyRoute.handleRequest`                                                                               |
| Custom verbs (PROPFIND, MKCOL, LOCK, …)              | `routes(app, { hono })`: raw Hono routes at the same slot (see below)                                                                                     |
| Routes from a shared contract                        | `registerContract(app, contract, handlers)`; `schemaFromEndpoint` for a hand-written `FamilyRoute`                                                        |
| Middleware before / after authentication             | `hooks.beforeAuth` / `hooks.afterAuth` (a handler, or `{ path, handler }`)                                                                                |
| Another authenticated surface                        | `auth: { '/partner/*': apiKeyAuth({ verify }) }`                                                                                                          |
| Your PAT / HMAC / path-key scheme                    | `apiKeyAuth({ verify })` — return a principal or `null`; throw a `ServiceError` for 403                                                                   |
| Map a verified address to your account               | `accessAuth({ resolveUserId })`                                                                                                                           |
| Extra trusted origins (Pages, custom host)           | `hardening.origin.allowedOrigins` (a list, or `(env) => list`)                                                                                            |
| Uploads                                              | `hardening.contentType.allowed: ['application/json', 'multipart/form-data']`, `hardening.maxBodyBytes`                                                    |
| A bigger body on one path                            | `hardening.maxBodyBytes: { default, paths: [{ match, maxBytes }] }`                                                                                       |
| A body ceiling from a binding                        | `hardening.maxBodyBytes: (env) => Number(env.MAX_BODY_BYTES)` (or `(env) => ({ default, paths })`), resolved per request; invalid fails closed with a 500 |
| A non-JSON endpoint (git smart-HTTP, XML)            | `hardening.contentType.allowByPath` (guarded, preferred); `hardening.origin.exclude` (logged at startup)                                                  |
| An arbitrary-type upload plane (WebDAV `PUT`)        | `hardening.contentType.allowByPath: [{ match, allow: 'any' }]`: any or no type, body cap still applies                                                    |
| A webhook handshake that is an empty POST            | `hardening.contentType.allowEmptyBody` (logged at startup; non-empty bodies are still checked)                                                            |
| A path a rate-limit rule must not charge             | `rateLimits[].exclude`                                                                                                                                    |
| Your logger / redacting sink                         | `logger: (env, requestId) => createLogger(…, sink)`                                                                                                       |
| A protocol dialect (Subsonic, WebDAV)                | `errors.toResponse` app-wide, or `FamilyRoute.errorMapping()` per route                                                                                   |
| A per-path error body (an OpenAI-compatible `/v1/*`) | `errors.shapes: [{ match: '/v1/*', toBody: (e) => ({ error: { message: e.message, type: e.type, code: e.code } }) }]`                                     |
| More context variables                               | the `V` type parameter                                                                                                                                    |
| Which paths are `no-store`                           | `sensitivePaths: ['/generate-totp', '/user/', /^\/export\//, (path) => …]` (see below)                                                                    |
| Diagnose a 5xx in your own log sink                  | `errors.reportUnhandled(error, { status, requestId, method, route })`                                                                                     |

### `apiKeyAuth` for keys with no user (path keys)

`verify` returns `{ userId, email }` for a key that stands for a person (published as `AuthenticatedUserId` /
`AuthenticatedUserEmailAddress`, as before) or **`{ keyId, applicationId? }` for a key that does not**: a path key in a
webhook URL, a service token. The second form publishes `AuthenticatedKeyId` (and `AuthenticatedApplicationId`) and
**no user**, so nothing has to invent an owner for the key's actions. Read it with `authenticatedKeyId(c)`.

```ts
auth: { '/hook/*': apiKeyAuth<Env>({ verify: async (c) => (await keys.lookup(c)) ?? null /* { keyId: 'k_1', applicationId: 'app_9' } */ }) },
```

It stays fail-closed: `null`, a blank or oversized (over 256 characters) id, or any value that is neither shape is a
`401` before the handler runs. An identity rate limit on that surface keys on `key:<keyId>` instead of the client
address. **Contract caveat:** `registerContract`'s fail-closed check for `auth: 'apiKey'` is satisfied by
`AuthenticatedUserId` _or_ `AuthenticatedKeyId`, and an `auth: 'access'` endpoint still needs the user; in a handler of a
key-only surface `c.get('AuthenticatedUserId')` is `undefined` although `FamilyVariables` types it as always present, so
read `authenticatedKeyId(c)` there.

### Per-path error shapes (`errors.shapes`)

An OpenAI-compatible gateway must answer `{ error: { message, type, code } }` on `/v1/*` while the SPA's `/user/*` keeps
`{ Exception }`. `errors.shapes` shapes **only the body**, per path, for the error boundary and for every rejection the
kit answers directly: the 404, auth, the method / body-size / content-type / origin guards and both rate-limit 429s.
`toBody` receives `{ status, type, code, message }` (never the raw error) and a read-only request context (below); `message` is the exposed 4xx message or the generic
masked 5xx one. The status, `Allow` / `Retry-After`, redaction and logging are not reachable from a shape. The first
matching shape wins, a surface-wide `toResponse` wins over a shape, and a `toBody` that throws or returns something
unserializable falls back to the default envelope.

#### Request context (the second argument)

`toBody(error, request)` also receives a read-only `ErrorRequestContext`: `{ url: URL, method, headers, locale? }`. It is how a
shape picks its dialect or language, and the one-argument form keeps working.

```ts
errors: {
  shapes: [
    {
      match: '/rest/*',
      toBody: (e, req) =>
        req.url.searchParams.get('f') === 'json'
          ? { 'subsonic-response': { status: 'failed', error: { message: e.message } } }
          : errorDocument(`<subsonic-response status="failed"/>`, 'application/xml'),
    },
  ],
  locale: (req) => req.headers.get('x-ui-lang') ?? undefined, // optional: defaults to the first Accept-Language tag
}
```

`headers` is a read-only view (`set`/`append`/`delete` throw) that omits `Authorization`, `Proxy-Authorization`, `Cookie`, `Cf-Access-Jwt-Assertion` and `X-Api-Key`, so a shape cannot echo a credential. `locale` is the first well-formed `Accept-Language` tag, or whatever `errors.locale` returns (a malformed tag or a throw leaves it absent). The body is never exposed. The context is the same on the error boundary and on every guard, auth and rate-limit rejection.

#### Non-JSON bodies (`DAV:error` XML)

A shape may return `errorDocument(body, contentType)` instead of a JSON-able value. The media type must be one of
`application/xml`, `text/xml`, `application/problem+json`, `application/problem+xml` or `text/plain` (never HTML or SVG);
anything else throws inside the shape and the default envelope answers. The kit appends `; charset=utf-8` and still owns
the status, `Allow` / `Retry-After`, the security headers (`nosniff`) and redaction. **Escape every interpolated value**
with `escapeXml`, including `message`: it turns `& < > " '` into entities and drops characters XML 1.0 cannot carry.

```ts
import { errorDocument, escapeXml } from '@rexezuge/http';

createApiApp<Env>({
  errors: {
    shapes: [
      {
        match: '/dav/*',
        toBody: (e) =>
          errorDocument(
            `<?xml version="1.0" encoding="utf-8"?><D:error xmlns:D="DAV:"><D:message>${escapeXml(e.message)}</D:message></D:error>`,
            'application/xml',
          ),
      },
    ],
  },
});
```

### The daily-limit message

`errors.dailyLimit` takes a detector that answers `{ resetsAt, message? } | null` (`isD1DailyLimitError` from `@rexezuge/d1` satisfies it). A spent allowance answers `503 ServiceUnavailable` with `Retry-After`; when the detector result carries a `message`, that text is the 503's message instead of the catalog wording:

```ts
errors: {
  dailyLimit: (error) => {
    const limit = isD1DailyLimitError(error);
    return limit === null ? null : { ...limit, message: 'The daily database allowance is spent; it resets at 00:00 UTC.' };
  },
}
```

The message is the detector's, never the caught error's: it must be a string, control characters are dropped, whitespace collapsed and it is cut to 200 characters (`DAILY_LIMIT_MESSAGE_MAX`); anything else falls back to the catalog wording.

### Gzip request bodies: `readRequestBody` / `requestBodyStream`

Neither the platform nor the kit inflates a request body (`git` gzips a fetch request over 1 KiB). Framework-free, from the root barrel:

```ts
import { readRequestBody, requestBodyStream } from '@rexezuge/http';

const bytes = await readRequestBody(request, { maxBytes: 50 * 1024 * 1024 }); // Uint8Array, inflated
const stream = await requestBodyStream(request, { maxBytes: 50 * 1024 * 1024 }); // ReadableStream<Uint8Array>
```

- `Content-Encoding` is `identity` (or absent), `gzip` or `x-gzip`; anything else, or a stacked list, is `UnsupportedMediaTypeError` (415). `encodings` (default `['gzip']`) can only narrow that; `[]` accepts identity only.
- The gzip magic (`1f 8b`) is checked on the first bytes before an inflater starts: a body that is not gzip, or a truncated or corrupt stream, is `BadRequestError` (400), with nothing reported as an unhandled rejection.
- `maxBytes` caps the **inflated** size (and an identity body). Past it the stream errors with `PayloadTooLargeError` (413) before that chunk is handed over, so a gzip bomb never holds more than `maxBytes` plus one chunk. The compressed bytes stay bounded by `hardening.maxBodyBytes`, which still runs first.
- The stream form pulls on demand (backpressure intact); `readRequestBody` is it collected into one `Uint8Array`.

### Per-path security header narrowing (`securityHeaders.paths`)

A page that needs a stricter policy than the app default (a public share page that loads nothing and may not be framed) says so per path. The rules are **narrow-only** and applied after the defaults:

```ts
securityHeaders: {
  paths: [
    {
      match: '/share/*',
      contentSecurityPolicy: "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      referrerPolicy: 'no-referrer',
    },
  ],
}
```

- `referrerPolicy` is one of `no-referrer`, `same-origin`, `strict-origin`, `strict-origin-when-cross-origin`.
- `contentSecurityPolicy` must contain `default-src` and `frame-ancestors`, each directive once, and must not contain `'unsafe-eval'`, a bare `*`, an `http:` source, or `'unsafe-inline'`, `data:`, `blob:` or a wildcard host in the directive that governs scripts (`script-src`, `script-src-elem`, `script-src-attr`, or `default-src` when `script-src` is absent). No comma, no control character. Anything else throws a `TypeError` at construction.
- The CSP replaces the default one on an **HTML** response there; the referrer policy applies to any response. The first matching rule wins; other paths are untouched.
- A `sensitivePaths` match is never weakened. A string rule that overlaps a sensitive entry and carries a CSP, or a referrer weaker than `same-origin`, throws at construction; a `RegExp` or predicate that overlaps at runtime is skipped (only `no-referrer` and `same-origin` apply on a sensitive path, and its CSP is never replaced).
- **`appliesTo: 'any'`** (default `'html'`) sends the rule's CSP on **every** content type (a `text/plain` 404, an audio stream) and on a `sensitivePaths` match, which is how a public capability URL that must also stay `no-store` gets its tightest policy (Edge-Sonic's `/share` page replaces its local `shareHeaders.ts` with `{ match: '/share/*', appliesTo: 'any', contentSecurityPolicy, referrerPolicy: 'no-referrer' }`). It is allowed because it is narrow-only: the policy is compared with the app's **own** default CSP (including its `scriptHashes` and `strictStyles`) and must allow nothing more, directive by directive. A fetch directive may list only sources the default already allows for it (or be `'none'`); `form-action`, `base-uri` and `frame-ancestors` must be restated and no looser; only `sandbox`, `upgrade-insecure-requests` and `block-all-mixed-content` may be added; a reporting or unknown directive throws. Equal or stricter is accepted, looser throws a `TypeError` at construction. It needs a `contentSecurityPolicy`, and it cannot relax anything: without it a sensitive path still never takes a CSP rule.

### Per-path `Cross-Origin-Resource-Policy`

Every response carries `Cross-Origin-Resource-Policy: same-origin`, which blocks a cross-site `<img src>` on a public share link. Relax it per path:

```ts
createApiApp<Env>({
  securityHeaders: { crossOriginResourcePolicy: { paths: [{ match: '/i/*', policy: 'cross-origin' }] } },
});
```

The default stays `same-origin` (`default` only accepts that literal). A path is relaxed only for a `GET` / `HEAD` that answered 2xx or 304, so an error envelope, a 429 and any mutation stay `same-origin`. A `sensitivePaths` path is never relaxed: a relaxed string that overlaps a sensitive string entry throws at construction, and an overlap the kit cannot decide up front (a `RegExp` or a predicate on either side) is refused per request. `policy` is `'cross-origin'` or `'same-site'`; `Cross-Origin-Embedder-Policy` is unchanged.

### Multipart contract endpoints and empty query values

A contract endpoint with `body: { kind: 'multipart', fields?, files }` (see `@rexezuge/contracts`) is parsed by `registerContract`: undeclared or repeated parts are `400`, each file is held to its `maxBytes` (`413`) and its allow-list of media types (exact or a `image/*`-style family, `415`, with magic-byte checks for PNG, JPEG, GIF, WebP, AVIF and PDF; other types are declaration-only). `createApiApp` registers the route with its content-type guard, which then accepts `multipart/form-data` for that method and path only; no `contentType.exclude` is needed and every other route keeps its allow-list. The body is buffered by `formData()`, so give the path a `hardening.maxBodyBytes` ceiling that fits the files. A route registered by hand with `routeFromEndpoint` is not admitted automatically.

Indexed files (`files[n]`, with `maxCount` and `maxTotalBytes`) and `json-or-multipart` bodies (one route, `application/json` or `multipart/form-data` with the JSON in a `jsonField` part, validated by the same schema) follow the same rules; see `@rexezuge/contracts`. On a `json-or-multipart` route the content-type guard admits exactly those two types, and the multipart form is read before chanfana sees it, re-issued as the JSON document it carries.

A contract endpoint also keeps an empty query value as `''` (`?q=` is `{ q: '' }`); chanfana alone turns it into `null`, which a string schema rejects.

### Empty-body handshakes (`allowEmptyBody`)

Microsoft Graph validates a webhook with an empty `POST` declaring `Content-Type: text/plain`, sometimes without `Content-Length`. Rather than `exclude` the whole path from the content-type guard, list it in `hardening.contentType.allowEmptyBody` (same matchers as `exclude`): on those paths only, a request with **no body** passes whatever its type, and the guard stays on for everything else. Emptiness is read from the stream, never trusted from the header: `Content-Length: 0` or no `Content-Length` makes the guard read the first chunk, and a body that turns out to be non-empty is checked against `allowed` like any other (a `Content-Length: 0` claim is dropped, the stream replayed to the route intact). It is never on by default and the patterns are logged at startup.

### Rejected requests release their body

A guard rejection (403 origin, 415 content type, 413 body size, 405 method) cancels the request body it will not read, and the streaming size cap cancels the reader it stops at, instead of the stream being left dangling. Under `vitest-pool-workers` (workerd) an abandoned body stream surfaces its teardown as an unhandled rejection after the correct envelope was answered; a consumer's `onUnhandledError` filter for 4xx `ServiceError`s can be removed once on this version. The body-size stream cap is now the kit's own (it no longer wraps Hono's `bodyLimit`).

### Per-path content types: `allowByPath` (prefer it over `exclude`)

A non-JSON endpoint under a guarded prefix used to be carved out with `contentType.exclude`, which leaves it with **no** content-type guard. Declare what it takes instead:

```ts
createApiApp({
  hardening: {
    contentType: {
      allowByPath: [{ match: '/git/*', allow: ['application/x-git-upload-pack-request', 'application/x-git-receive-pack-request'] }],
    },
  },
});
```

On a matching path **exactly** those types are accepted and the global `allowed` list is not (a JSON body on `/git/*` is a `415`); everywhere else nothing changes. `match` is the usual matcher (`string`, `RegExp`, predicate), a rule applies wherever it matches (inside `paths` or not), and the first matching rule wins. Wildcards (`application/*`, `*/*`), parameters and an empty list throw at construction, so a rule can narrow a path but never open it to anything. Rules are logged once at startup. It is named `allowByPath` because `contentType.paths` already says where the JSON guard runs.

Precedence: a registered multipart contract route wins over a rule (on that method and path the guard takes the types the contract declared and ignores `allow`), and a path that is in both a rule and `exclude` is still guarded by the rule. `exclude` keeps working unchanged for what it always did, but reach for `allowByPath` first.

### The body cap streams

A body with no `Content-Length` (or one next to `Transfer-Encoding`) is **counted, never buffered**. The handler receives a pass-through `ReadableStream`: chunks are forwarded as they are pulled and only a running byte total is kept, so a chunked 5 GiB WebDAV upload under a 5 GiB per-path cap costs one chunk of memory, not 5 GiB. Backpressure is preserved (the source is pulled only as fast as the handler or a downstream `fetch` reads).

| Situation                                                                                          | Result                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Declared `Content-Length` over the cap                                                             | `413` at once, before any read (unchanged fast path)                                                                                                                                                                              |
| Body ends, or overflows, inside the first 64 KiB                                                   | decided before the handler starts: `413` and the handler never runs, even if it would not have read the body                                                                                                                      |
| Overflow later, mid-stream                                                                         | the stream errors with a `PayloadTooLargeError` and the source is cancelled. A handler that lets it escape (`await request.json()`, a stream copy, a `fetch(url, { body })` that rejects) is answered `413` by the error boundary |
| Overflow later, and the handler caught the error and answered something else (`500`, `502`, `200`) | the kit replaces that response with the `413` envelope, because the upload was truncated. A response already streaming to the client cannot be replaced; there the connection is cut                                              |

The only bytes held back are the 64 KiB lookahead (a constant, not a buffer that grows), so a handler starts after the first 64 KiB or the whole body has arrived, whichever is smaller. Cancelling uses the same tolerant release as every other guard, so nothing is reported as an unhandled rejection under Node/undici or workerd.

### Any type, body still capped: `allow: 'any'`

An upload plane that takes arbitrary media types (a WebDAV `PUT` of whatever the user stores) should not be `exclude`d from the content-type guard: say so with a rule.

```ts
hardening: {
  maxBodyBytes: { default: 1_048_576, paths: [{ match: '/dav/*', maxBytes: 5 * 1024 ** 3 }] },
  contentType: { allowByPath: [{ match: '/dav/*', allow: 'any' }] },
}
```

On a matching path any `Content-Type`, or none, is accepted. Only the type check is skipped: the body cap (declared and streamed), the method guard and the origin guard all still run, the startup log names the path, and `'any'` is a literal you can grep for. It is not a wildcard: `'*/*'`, `'application/*'`, `['any']` and `'ANY'` still throw at construction. A registered multipart contract route on the same method and path still wins and takes the types the contract declared. Prefer this over `exclude`, which also skips the guard for anything under a JSON prefix by accident.

### Custom verbs, per-path limits and excludes (a WebDAV worker)

`routes(app)` gets chanfana's router, which registers one method per route and rejects `on([…], …)`. The second argument is the raw Hono instance, mounted at the same position, so every guard, limiter, auth step and the error boundary still apply (the routes are just not in the OpenAPI document). The method guard still decides which verbs exist: list the custom ones in `hardening.methods`. A request outside the list is a `405` that carries `Allow: <the configured methods>` (RFC 9110); the header comes from `mapError`, so `FamilyRoute` and `errorResponseFromUnknown` answer it too (`MethodGuardError.allow`). An unregistered method on a registered path is a `404` envelope, not a `405`, because Hono does not distinguish them.

Everything that loosens a guard is narrow, explicit and visible: a ceiling per path, or an `exclude` list. A matcher is the same type `sensitivePaths` takes (`string` exact, a trailing `/` or `/*` prefix, `RegExp`, predicate). There is no switch that turns a guard off. Every `hardening.*.exclude` pattern is logged once at startup (a static message listing the patterns) so the loosening shows in the logs.

```ts
createApiApp<Env>({
  hardening: {
    methods: [...DEFAULT_ALLOWED_METHODS, 'PROPFIND', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'PROPPATCH', 'REPORT'],
    // JSON everywhere is capped at 1 MiB; the DAV plane takes file bodies. The first matching rule wins.
    maxBodyBytes: { default: 1_048_576, paths: [{ match: '/user/volumes/', maxBytes: 5 * 1024 ** 3 }] },
    // The DAV plane carries XML and is called cross-origin; the rest of /user/* keeps both guards.
    contentType: { exclude: [/^\/user\/volumes\/[^/]+\/[^/]+\/files\//] },
    origin: { exclude: [/^\/user\/volumes\/[^/]+\/[^/]+\/files\//] },
  },
  // A rule's `path` is a Hono pattern; `exclude` carves a namespace another rule owns out of it.
  rateLimits: [{ path: '/:owner/:volume/*', keyPrefix: 'webdav', windowMs: 60_000, max: 600, exclude: ['/user/'] }],
  routes: (app, { hono }) => {
    app.get('/health', (c) => c.json({ ok: true }));
    hono.on(['PROPFIND', 'MKCOL', 'COPY', 'MOVE'], '/user/volumes/:owner/:volume/files/*', handleDav);
  },
});
```

`maxBodyBytes` caps a declared `Content-Length` and a streamed (chunked) body alike, and the streamed cap replaces the request body, so a JSON body chanfana validates is capped before it is parsed. See [The body cap streams](#the-body-cap-streams) for exactly how.

Closed, with no flag: the slot order, the error envelope and its masking, `no-store` on every response of a sensitive path, the CSP
(strict everywhere, Swagger UI's directory on the docs page only), log redaction (no caught value, message or stack in a log line), `email_verified` enforcement, the origin guard on `/user/*`, the
`@final` route `handle()`.

## Renamed: `toErrorResponse` → `errorResponseFromUnknown`

The free function collided with `ServiceError#toErrorResponse()` in
`@rexezuge/errors`. `toErrorResponse` stays as a `@deprecated` alias and is removed
in 2.0; the kit codemod rewrites imports from `@rexezuge/http` (and only those).

## Test seams

Rate-limit buckets are **per limiter**, that is, per app instance: each `rateLimit(...)` (and each
`createApiApp` rule) owns its own bucket map, so two apps in one isolate never share a count. Only the
_registry_ the test seams walk is module-global. Suites reset and inspect every limiter's buckets through the
`/testing` subpath, kept off the production barrel:

```ts
import { getRateLimitBucketCountForTests, resetRateLimitForTests } from '@rexezuge/http/testing';
```

The same names on the root barrel are deprecated and removed in 2.0.

## Context types are structural

Every entry point takes a context _shape_ (`RateLimitContext`, `HeaderContext`,
`RouteContext`) rather than Hono's `Context<…>`. That keeps this package from
pinning the generic parameters, lets a bare-`Request` dispatcher share the same
middleware, and makes every suite runnable in plain Node — which is what the
tests here do.

## Null and undefined

`null` means absent, `undefined` means not supplied — see the kit's `AGENTS.md`.
Never compare one of these results against `undefined`: `null` does not equal it,
so the check silently goes false and reads as "always present".
