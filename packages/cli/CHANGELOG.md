# @rexezuge/cli

## 2.0.0

### Major Changes

- 15a9ab1: SDK 2.0: removes the deprecated 1.x surface, enforces every `@final` member at construction, and makes new repos scaffold-only. Full guide, with the
  per-consumer audit and replacements: [`docs/migrations/2.0.md`](https://github.com/Rexezuge-CloudflareWorkers/SDK/blob/main/docs/migrations/2.0.md).

  **BREAKING CHANGES**

  - `@rexezuge/http`: removed `toErrorResponse` (use `errorResponseFromUnknown`; the codemod rewrites it), `DOCS_CONTENT_SECURITY_POLICY` (`createApiApp` has
    not sent it since 1.19) and the root-barrel `resetRateLimitForTests` / `getRateLimitBucketCountForTests` (import `@rexezuge/http/testing`).
  - `@rexezuge/runtime`: removed the root-barrel `resetBreakerForTests` / `resetLogLevelForTests` (import `@rexezuge/runtime/testing`).
  - `@rexezuge/runtime`: `AbstractEntrypointWorker` (`fetch`, `scheduled`), `AbstractDurableObjectWorker` (`fetch`), `AbstractQueueWorker` (`queue`),
    `AbstractWorkflowWorker` (`run`) and `AbstractScheduledTask` (`handle`) now throw a `TypeError` at construction when a subclass redeclares the `@final`
    member. To capture the invocation's bindings without overriding `handle`, use the new `createRunRecorder(env)` argument and the new
    `beginInvocation(env)` hook.
  - `@rexezuge/identity`: removed `IDENTITY_MIGRATION_SQL` (use `IDENTITY_MIGRATIONS`, `USERS_SCHEMA`, `UPGRADE_USER_IDENTITY`).
  - `@rexezuge/tooling`: removed the `projectDirs` option of `defineRepoLintConfig` (declare `layers` in `.rexezuge.jsonc`), and
    `@rexezuge/tooling/test/mocks/cloudflare-workers` with its root re-exports (use `@rexezuge/testing/cloudflare-workers`).
  - `@rexezuge/web`: removed the inline-style tokens `theme`, `buttonColors`, `cardStyle`, `inputStyle`, `tableCardStyle`, `thStyle`, `tdStyle`,
    `paginationBtnStyle`, `btnBase`, `btnBlueStyle`, `btnGreenStyle`, `btnSmallStyle` (use the Tailwind class helpers over `@rexezuge/web/styles.css`).
  - `@rexezuge/errors`: the `ServiceUnavailable` catalog row is `expose: false`, matching the runtime (a 5xx message is never exposed unless a throw site opts in), and
    `HttpServiceError` now reads the catalog's `expose` so the two cannot disagree.

  **Other changes**

  - `@rexezuge/create-worker`: the test suite scaffolds all 12 supported feature combinations and requires `rexezuge doctor` to score 100 on each.
  - `@rexezuge/tooling`: `defineIntegrationVitestConfig({ pool })` accepts `cloudflarePool()` without a cast.
  - The reusable workflows are unchanged and stay on `@v1`; the tag now follows `WORKFLOW_TAG`, not the package major.

### Patch Changes

- Updated dependencies [15a9ab1]
  - @rexezuge/identity@2.0.0
  - @rexezuge/tooling@2.0.0

## 1.23.0

### Minor Changes

- 508e383: Wave 5 consumer feedback. Ten items, additive except where marked as a behaviour change.

  - **cli / tooling: repo-owned workflows.** The manifest takes `workflows.repoOwned: [{ file, reason }]` (JSON schema and `ManifestWorkflows` types updated). A declared file is exempt from the `workflows.callers` doctor check only; `reason` is required and non-empty; a declared file that does not exist fails doctor; the CI/CD callers and every file `rexezuge sync` generates or replaces can never be declared (the manifest is invalid). Doctor reports each declared file as an `INFO` line. Needed by Pigeongram's `android-build.yml`.
  - **http: BEHAVIOUR CHANGE, WebSocket upgrades are mutations.** `checkOrigin` and the `originGuard` (default `/user/*`) now treat a request carrying `Upgrade: websocket`, whatever its method, as a mutation: same origin rules, fail closed with no `Origin`/`Referer`, `Sec-Fetch-Site` cross-site refused. New export `isWebSocketUpgrade`. Affected consumers: Pigeongram `/user/updates` (its own `socketOriginGuard` hook and `session/origin.ts` wrapper become redundant, and its upgrade clients must send `Origin`, which browsers always do). Edge-Git's `/realtime/ws` is outside `/user/*` and the origin guard, so it is unaffected. No other consumer has an upgrade route under a guarded path.
  - **runtime: JSON log sink.** `createJsonSink({ write?, redaction?, now? })` writes one JSON object per line (`level`, `message`, `timestamp`, `scope?`, `fields?`) for Workers Logs. Every value goes through the shared redactor first (default or strict mode) and redaction cannot be switched off in this sink.
  - **http / runtime: strict redaction keeps the kit's own log lines.** The error boundary's `Request rejected` / `Request failed with a server error` lines (and the cron dispatcher's status lines) now pass their fields as separate `key=value` string arguments (`type`, `status`, `requestId`, `method`, `route`, `errorName`, `errorCode`) instead of one object, so a strict-mode logger keeps them rather than printing `[redacted object]`. Strict mode itself is unchanged. A consumer that asserted on the old object argument of these lines must assert on the strings.
  - **runtime: the default scheduled `TaskLogger` honours `LOG_LEVEL`** (from the run's `env`, then `process.env`, then `setLogLevel`), like the HTTP request logger: `LOG_LEVEL=error` now drops its `warn` lines. Redaction is unchanged.
  - **http: `securityHeaders.paths[].appliesTo: 'any'`.** A per-path CSP can apply to every content type and to a `sensitivePaths` match, because it is narrow-only: it is checked directive by directive against the app's own default CSP and anything looser throws at construction. Default `'html'` is unchanged. Replaces Edge-Sonic's local `shareHeaders.ts`.
  - **d1: `createColumnCipher({ keys, info? })`** with `seal` / `open` / `sealJson` / `openJson` / `resolveKeys` for a DAO that does not extend `EncryptedDAO`; `EncryptedDAO` is now built on it and the stored format is unchanged (frozen fixture test). With `info` it uses the salted HKDF envelope.
  - **tooling: `worker-cd.yml` input `web-build-env`.** Newline `KEY=VALUE` build-time variables for the SPA builds; only `VITE_`-prefixed keys are accepted, a name containing SECRET, TOKEN, PASSWORD or PRIVATE is refused, and any other line fails the step. Lets Pigeongram use the SDK Pages deploy.
  - **tooling: vitest aliases.** The manifest-derived `<scope>/web` alias is skipped when `apps/web/src` has no `index.*` file, so an SPA no longer shadows a workspace package of that name.
  - **http (tests only): `createApiApp.test.ts` split** under the 400-line god-file limit.

### Patch Changes

- Updated dependencies [508e383]
  - @rexezuge/identity@1.23.0
  - @rexezuge/tooling@1.23.0

## 1.22.1

### Patch Changes

- 09b83c7: Logging defaults: every default logging path is redacted, and the default request logger honours `LOG_LEVEL`

  - **runtime (fix)**: `AbstractScheduledTask`'s default `logger()` (the `TaskLogger`) wrote straight to `console.warn`/`console.error`. It now goes through the shared default redactor (`createLogRedactor`), the same rules as `createLogger`'s default sink. The worker bases' default `reportUnhandled` (static message plus `{ errorName, errorCode? }`) and `EmailEventsDispatcher`'s `reportUnhandled` are routed the same way. Consumers may only make this stricter, by overriding the port.
  - **runtime**: `createLogger`'s options form (`{ sink?, redaction? }`) already honoured `env.LOG_LEVEL` (default `info`, unknown values `info`) like the bare-sink form; this is now covered by tests for both forms and strict mode.
  - **http (fix)**: the default request logger, including `createApiApp({ logger: { redaction } })`, now floors at `LOG_LEVEL` read from the request `env` (then `process.env`, default `info`, unknown values `info`), as `createLogger` does. The app is built once without `env`, so the level is read per emit. The default logger therefore no longer emits `debug` unless `LOG_LEVEL=debug`. The `ACCESS` binding rejection debug line is redacted too.

- Updated dependencies [09b83c7]
  - @rexezuge/identity@1.22.1
  - @rexezuge/tooling@1.22.1

## 1.22.0

### Minor Changes

- 86a2b45: Wave 4b feedback

  - **http (fix)**: the request body cap streams. A body with no `Content-Length` (or one next to `Transfer-Encoding`) is no longer read into memory before routing: the handler receives a pass-through stream that counts bytes, so a chunked 5 GiB upload under a 5 GiB cap costs one chunk. A body that ends or overflows inside the first 64 KiB is decided before the handler starts (`413`); a later overflow errors the stream with a `PayloadTooLargeError`, and the kit answers `413` even when the handler swallowed the error and answered `500`. The declared-length fast path is unchanged.
  - **http**: `hardening.contentType.allowByPath: [{ match, allow: 'any' }]` accepts any (or no) content type on a path while the body cap, method and origin guards still apply. Wildcards inside type strings stay forbidden; a multipart contract route still wins. Use it instead of `exclude` for an arbitrary-type upload plane.
  - **http**: `errors.shapes[].toBody(error, request)` receives a read-only `{ url, method, headers, locale? }` (credential headers omitted, no body); `errors.locale` overrides the `Accept-Language` derivation. The one-argument form keeps working.
  - **http**: `securityHeaders.paths: [{ match, contentSecurityPolicy?, referrerPolicy? }]`, narrow-only per-path rules applied after the defaults. The CSP is validated at construction (`default-src` and `frame-ancestors` required; no `'unsafe-eval'`, bare `*`, `http:`, or `'unsafe-inline'`/`data:`/`blob:`/wildcard for scripts), and a `sensitivePaths` match is never weakened.
  - **http**: `readRequestBody(request, { maxBytes, encodings? })` and `requestBodyStream` honour `Content-Encoding` identity/gzip/x-gzip (`415` otherwise), check the gzip magic up front (`400`), and cap the inflated size (`413`) without holding more than `maxBytes` plus one chunk.
  - **http**: the `errors.dailyLimit` detector result may carry a `message` (string, sanitised, 200 characters at most) that is exposed on the 503.
  - **d1**: `EncryptedDAO` accepts a key provider `() => string | string[] | Promise<...>`, resolved lazily once per instance and cached (a failure is not cached). The sync form is unchanged.
  - **tooling / cli**: the `god-files` allowlist is a ratchet. Entries may record `{ file, lines }`; a listed file that grows fails the check, one under the soft limit is reported removable, and `rexezuge god-files --ratchet` (alias `--update`) only ever lowers the records (a plain path list migrates by recording current sizes).
  - **web**: `TypeToConfirmModal` takes an optional `cost` node rendered above the confirmation input. README fixes: `useCurrentUser` defaults to `/user/me`, and `createSpaI18n` initializes asynchronously (`await spaI18n.ready`).

### Patch Changes

- Updated dependencies [86a2b45]
  - @rexezuge/identity@1.22.0
  - @rexezuge/tooling@1.22.0

## 1.21.0

### Minor Changes

- 2fea4af: Wave 4a feedback

  - **web**: `cn` no longer treats every arbitrary value `[...]` as a length. Only an explicit `length:`/`number:` hint, a leading digit/sign/dot with an optional CSS unit, or `calc(`/`min(`/`max(`/`clamp(` merges; `var(...)`, `#hex`, `rgb(`/`hsl(`/`oklch(`, a `color:` hint and anything unknown stay in source order. `border border-[var(--c)]`, `ring-2 ring-[var(--c)]` and `focus-visible:ring-2 focus-visible:ring-[var(--x)]` keep both classes, so the kit's Button, Card and Input keep their border and focus ring. When `configureClassMerge` registered a merger, the kit's built-in merge is skipped entirely (flatten, dedupe, then the merger).
  - **shared / runtime / http**: strict log redaction, `{ mode: 'strict' }`, an allowlist for repos that relay user content: every non-primitive argument becomes `[redacted object]`, an `Error` becomes `[Name]`, strings (the message included) still go through key/pattern redaction. Reachable through `createLogRedactor`, `redactingSink`, `createLogger(ns, repo, env, { sink?, redaction? })` (the options form always redacts) and `createApiApp({ logger: { redaction } })`. Strict cannot be combined with `maxDepth`/`maxEntries`, and an unknown mode throws. The default mode is unchanged.
  - **contracts / http**: a file's `mediaTypes` may name a family (`image/*`, `video/*`, `audio/*`, `text/*`). Magic-byte sniffing stays under a wildcard, a type outside the family is `415`, and a bare `*/*` (or any other family) throws at definition time. A wildcard never admits active content: a declared `image/svg+xml`, `text/html`, `text/javascript`, `text/ecmascript`, `text/xml`, `text/xsl`, `application/xhtml+xml` or any `+xml` type (`ACTIVE_CONTENT_MEDIA_TYPES`), or bytes that sniff as SVG/HTML/XML, is `415`; such a type is accepted only when listed exactly.
  - **contracts / http / web**: `files: { x: { pattern: 'files[n]', maxCount, maxBytes, maxTotalBytes?, mediaTypes } }` accepts `files[0]` to `files[maxCount - 1]` (decimal, no leading zero, each once) as a `File[]`, with a count cap, a per-file cap and a total cap, and unknown parts still `400`. `body: { kind: 'json-or-multipart', json, multipart: { jsonField, files } }` takes `application/json` or `multipart/form-data` (the JSON in `jsonField`, e.g. `payload_json`), validates both with the one `json` schema, and hands the handler `{ json, files }`. The content-type guard admits exactly those two types on the route, OpenAPI documents both, and the web client sends `FormData` as is and anything else as JSON.
  - **http**: `hardening.contentType.allowByPath: [{ match, allow }]` accepts exactly the listed (concrete, wildcard-free) media types on a matching path instead of the global list, so a non-JSON endpoint such as git smart-HTTP is guarded rather than excluded. A registered multipart contract route wins over a rule; `exclude` keeps working, but `allowByPath` is the recommended form.
  - **runtime**: `AbstractEntrypointWorker.cronInstanceName(tick)` chooses the cron Durable Object instance per schedule without overriding `onScheduled` (e.g. `` `cron:${tick.cron}` ``). The default stays `'global'`. The name must be 1 to 128 printable ASCII characters (`assertCronInstanceName`); anything else is reported and nothing is dispatched.
  - **errors / web**: `UpgradeRequiredError` (426, type `UpgradeRequired`, `UPGRADE_REQUIRED`, exposed message). `@rexezuge/web` decodes it by type and by status.

### Patch Changes

- Updated dependencies [2fea4af]
  - @rexezuge/identity@1.21.0
  - @rexezuge/tooling@1.21.0

## 1.20.0

### Minor Changes

- d663697: Wave 3b (Image-Host, CalDAV-Bridge) feedback

  - **http**: `securityHeaders: { crossOriginResourcePolicy: { paths: [{ match, policy: 'cross-origin' | 'same-site' }] } }` relaxes `Cross-Origin-Resource-Policy` on public paths (a share link used by a cross-site `<img>`). The default stays `same-origin`. Only a `GET`/`HEAD` answering 2xx or 304 is relaxed; a `sensitivePaths` match never is: an overlap decidable from string entries throws at construction, any other is refused per request.
  - **contracts / http / web**: `defineEndpoint({ body: { kind: 'multipart', fields?, files: { name: { maxBytes, mediaTypes, optional? } } } })`. `registerContract` parses `formData()` and answers `400` for an unknown, repeated or mistyped part or a missing file, `413` over a file's `maxBytes`, and `415` for a media type outside the allow-list or bytes that contradict it (PNG, JPEG, GIF, WebP, AVIF and PDF are sniffed; other types are declaration-only). The route alone is admitted by the content-type guard (`multipart/form-data` only), with no `exclude`. OpenAPI documents `multipart/form-data`; `createApiClient` and `createContractClient` pass `FormData` through with no JSON encoding and no `Content-Type`. `400`, `413` and `415` are implied errors.
  - **http**: a contract keeps an empty query value as `''` (`?q=`); chanfana alone turned it into `null`.
  - **tooling / cli**: `features.secrets: { <secret_name>: { source: 'external', env } }` declares a secret `init-secrets` cannot generate. It is created from `env` when the store lacks it, fails naming the variable (never the value) when it is unset or empty, and is never replaced. `worker-cd.yml` declares an optional `EXTERNAL_SECRETS_JSON` (variable name to value), exposed to the `Initialize Cloudflare Secrets` step only. The cd caller template and `rexezuge sync`'s secret mapping now include it.
  - **http**: `errors.shapes[].toBody` may return `errorDocument(body, contentType)` for a non-JSON body (`application/xml`, `text/xml`, `application/problem+json`, `application/problem+xml`, `text/plain`), e.g. `DAV:error` XML. Status, `Allow`, `Retry-After`, security headers and redaction stay kit-owned. `escapeXml` is exported for the interpolated values.
  - **http**: rejecting a `FormData` request body (`413`) no longer raises "ReadableStream is already closed" under Node's undici; the body discard and the streaming cap tolerate a closed, errored or locked stream.

### Patch Changes

- Updated dependencies [d663697]
  - @rexezuge/identity@1.20.0
  - @rexezuge/tooling@1.20.0

## 1.19.0

### Minor Changes

- e98c2d1: Wave 3 (AWS-AccessBridge, Agent-Router) feedback

  - **runtime**: `redactingSink(inner, options?)` is exported. It redacts by key name (authorization, cookie, password, secret, token, api/access/private key, session, credential, signature; any depth, objects, arrays, Error props, Headers, Map) and by value pattern (Bearer, JWT, AWS key ids, `sk-` keys, `token=` pairs). It handles cycles, caps depth and size, never throws and never mutates. Options only add keys and patterns. The core is `createLogRedactor` in `@rexezuge/shared`; `@rexezuge/runtime` now depends on `@rexezuge/shared`, and `@rexezuge/http`'s default request logger redacts through the same core (no raw mode).
  - **http**: `securityHeaders` / `createApiApp({ securityHeaders })` take `scriptHashes` (sha256/384/512 only) or a per-request `scriptNonce`, plus `strictStyles`; `inlineScriptHashes(html)` computes hashes. `rexezuge spa-shell verify` warns on inline scripts.
  - **http**: `hardening.maxBodyBytes` accepts `(env) => number | { default, paths }`, resolved per request; an invalid value fails closed with a 500.
  - **contracts / http / web**: `defineEndpoint({ status: 201 | 202 | 203 })`; `registerContract` answers it, OpenAPI documents it, the client accepts it. 204 means no body.
  - **http**: `errors.shapes: [{ match, toBody }]` shapes the error body per path for the boundary, the 404 and every guard, auth and rate-limit rejection. Status, headers, masking and logging stay kit-owned.
  - **http**: `apiKeyAuth` `verify` may return `{ keyId, applicationId? }`, publishing `AuthenticatedKeyId` and no user; `authenticatedKeyId(c)` reads it. Contract `auth: 'apiKey'` accepts it. The identity rate limit keys on it.
  - **http**: `routes(app, { registerContract })` is bound to `createApiApp<E, V>`'s types, so handler `c.env` survives an `app` that collapses to `any`.
  - **tooling / cli**: `features.d1.legacyName` + `reason` and `features.kv.legacyBindings` allow a non-UPPER_SNAKE binding with a written reason; doctor reports WARN `manifest.legacy-bindings`.
  - **docs**: rate-limit buckets are per limiter (per app instance), not module-global.

  Behaviour changes (secure defaults):

  - `createLogger`'s default sink is now `redactingSink(consoleSink)`. Log arguments are redacted and capped; `consoleSink` is the raw opt-out.
  - The default HTML CSP is `script-src 'self'`, without `'unsafe-inline'`. A shell with inline scripts must pass `scriptHashes` or `scriptNonce`. The `/docs` page now admits its boot script by hash; `DOCS_CONTENT_SECURITY_POLICY` is deprecated and no longer sent.
  - `@rexezuge/http`'s default request logger (used when `logger` is not given) now redacts its arguments.
  - The `/user/*` accessAuth binding-rejection debug log now carries only the error class name.
  - The 404 handler and the rate-limit 429 now go through the error boundary (`errors.headers` / `toResponse` / `shapes` apply; a warn log line is emitted).
  - `apiKeyAuth` answers 401 for a blank or oversized (over 256) principal id.

### Patch Changes

- Updated dependencies [e98c2d1]
  - @rexezuge/identity@1.19.0
  - @rexezuge/tooling@1.19.0

## 1.18.1

### Patch Changes

- 40abfac: Fix `@rexezuge/http/hono`: a request rejected by a hardening guard (405, 413, 415, 403) was answered correctly but also reported as an unhandled rejection under `@cloudflare/vitest-pool-workers`, because the guard threw and Hono's `onError` only attached a handler a tick later. `methodGuard`, `bodyLimitGuard`, `contentTypeGuard` and `originGuard` now answer the rejection directly through `respondWithError` with the app's error options (envelope, log line, `Allow` and `Retry-After` unchanged; security headers and request id still applied), and the wrappers await the inner guard. `ERROR_OPTIONS_KEY` moves to `errorHandler.ts` (still exported from `createApiApp`).
- Updated dependencies [40abfac]
  - @rexezuge/identity@1.18.1
  - @rexezuge/tooling@1.18.1

## 1.18.0

### Minor Changes

- f55f14e: Wave 2 (Mail-Bee, Mail-Meow, Mail-Otter) feedback.

  - `cli`/`tooling`: `migrations verify` no longer crashes (`c.migrations.map is not a function`) on the legacy map-format lock (`{ "<file>": "sha256:<digest>" }`). `verify` fails with a message that names `rexezuge migrations lock`; `lock` upgrades to the kit format and keeps every digest verbatim (a file edited after locking is still reported). An unrecognised lock shape is refused.
  - `cli`/`tooling`: `prepare-wrangler` checks template coverage. After the patches and before provisioning, the config must declare every binding (any top-level `binding`/`name` array or object), Durable Object name and migration class, queue producer/consumer, cron, var and `secrets.required` entry the template declares (presence by identity, never values; messages name fields only). `rexezuge prepare-wrangler --check` runs only that comparison against the file on disk. Repos can delete `scripts/deploy/check-wrangler-coverage.ts` and its `pre-deploy` step. Template and config paths are documented, and validated at run time, as repo-root-relative.
  - `tooling`: `ProxyEntry` takes `headers` and `origin: true`. `origin` rewrites `Origin` (and `Referer`, path kept) to the proxied worker's origin so local `/user` mutations pass the origin guard. Dev only; refused for a non-loopback target and alongside an `Origin`/`Referer` header; header control characters are refused.
  - `d1`: `encryptSecretSalted` / `decryptSecretSalted` (HKDF-SHA-256 over the 32-byte master key, random 16-byte salt and 12-byte IV, required `info` string), byte-compatible with the Mail-Bee / Mail-Otter email-action envelope, with fixtures produced by that code. Fail closed on a bad key length, a wrong key or `info`, tampering or a malformed envelope; fixed error messages, no key material.
  - `http`/`contracts`: a contract endpoint's `auth` emits OpenAPI `security`, and `createApiApp` registers `components.securitySchemes`: `CloudflareAccess` (apiKey in the `Cf-Access-Jwt-Assertion` header) and `ApiKey` (bearer) by default, replaceable per surface through `docs.security` (header, cookie, or a documented path key). `public` emits none. `schemaFromEndpoint` / `routeFromEndpoint` take the scheme names; the fail-closed 401 is unchanged.
  - `http`/`web`: `zod` is an optional `peerDependency` (`^4.4.3`) of `http` and `web` (as `contracts` already was), still a devDependency for the SDK's own tests, so a consumer keeps one copy.
  - `tooling`: `locales validate` reads only entries named like a locale tag; `*.test.*`, `*.spec.*`, `index.ts` and helper directories in the locales directory are ignored.
  - `http`: `hardening.contentType.allowEmptyBody` (a `PathMatcher` list). On matched paths only, a request with no body (Content-Length 0, or none and an empty stream) passes whatever its Content-Type (Microsoft Graph's handshake). Emptiness is read from the stream, so a non-empty body is still checked (fail closed). Never on by default; patterns logged at startup like `exclude`.
  - `web`: `CurrentUserGate` over `useCurrentUser` (loading; sign-in on 401/403 only; a retry screen calling `reload` for any other error; children), with `renderLoading` / `renderUnauthorized` / `renderError` slots. `@rexezuge/web/i18n` ships kit-owned labels in all twelve supported locales (`CURRENT_USER_GATE_STRINGS`, `currentUserGateLabels`, `useCurrentUserGateLabels`) and `LocalizedCurrentUserGate`, so apps add no locale keys.
  - `http`: guard rejections (403 origin, 415 content type, 413 size, 405 method) cancel the request body they will not read, and the streaming body cap (now the kit's own, no longer Hono's `bodyLimit`) cancels the reader it stops at, so an abandoned stream no longer surfaces as an unhandled rejection under `vitest-pool-workers` after the right envelope was answered. A consumer's 4xx `onUnhandledError` filter can be removed.
  - `cli`/`tooling`: reusable workflows work for callers outside the SDK's GitHub organization. `worker-cd.yml`, `backup-d1.yml` and `backup-main.yml` declare every secret they read under `on.workflow_call.secrets` (all `required: false`), so a caller can map them by name; `secrets: inherit` only reaches callers inside the same organization or enterprise and hands an outside caller empty secrets without any error. `worker-cd.yml`'s `plan` job starts with `Verify Cloudflare Credentials`, which fails before checkout naming an empty `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` (never printing values). Generated callers (`renderCaller`, `create-worker`, the six templates) map the secrets of their kind explicitly instead of `secrets: inherit` (least privilege; CI and the other workflows that read no secret have no block). `rexezuge doctor` reports a caller still on `secrets: inherit`: ERROR `workflows.caller-secrets-cross-org` when `GITHUB_REPOSITORY`'s owner is not the SDK's, WARN `workflows.caller-secrets-explicit` otherwise (also when `GITHUB_REPOSITORY` is unset locally); `rexezuge sync --write` rewrites only that line in place, keeping `with:` (such as `pre-deploy`), and inserts a `secrets:` block when a caller that needs one has none. `secrets: inherit` keeps working inside the organization, but because `worker-ci.yml` runs `doctor --strict`, the WARN fails CI there until converted. **Consumer action:** re-run `rexezuge sync --write` to convert callers from `inherit` to explicit mapping (an outside-organization caller can only map once `v1` has moved to the release that declares the secrets).

### Patch Changes

- Updated dependencies [f55f14e]
  - @rexezuge/tooling@1.18.0
  - @rexezuge/identity@1.18.0

## 1.17.1

### Patch Changes

- Updated dependencies [6b08f88]
  - @rexezuge/tooling@1.17.1
  - @rexezuge/identity@1.17.1

## 1.17.0

### Minor Changes

- 53374a7: Wave 1 (Records-Provider, Discord-Telegram-Bridge) feedback.

  - `tooling`: `defineRepoLintConfig` omits the browser-globals block when the manifest has no browser dirs (it emitted `files: []`, which ESLint rejects).
  - `tooling`/`cli`: the wrangler template is manifest-driven. `features.workers: [{ template, config? }]` (schema, validator) drives `prepare-wrangler` and `init-secrets`; the default stays `apps/api/wrangler.template.jsonc` to `wrangler.jsonc`. List each `config` in `worker-cd.yml`'s `worker-configs`.
  - `http`: the method guard's `405` carries `Allow: <hardening.methods>`. New export `MethodGuardError`; `mapError` copies its `allow` onto the response.
  - `runtime`: the worker bases' default `reportUnhandled` is redacted (static message plus `{ errorName, errorCode? }`, never the message, stack or value). Override the hook to receive the raw error in a sink you control. Behaviour change: a log line that used to print the error now prints its name.
  - `contracts`/`http`/`web`: a trailing wildcard path segment (`/:path*` or `/*`) is a typed param, and `response: { kind: 'text', mediaType? }` declares a text body (OpenAPI `text/plain`, the client resolves a string). `createApiClient`'s `request` takes `responseType: 'text'`.
  - `cli`: `sync` deletes vendored `prepare-wrangler-config` / `init-secrets` copies, then the orphaned `scripts/tsconfig.json` and `typecheck:scripts` when no TypeScript is left under `scripts/`, and creates the secrets-gated `backup-main.yml` caller when missing (new warn check `workflows.backup-main`; `callersFor` and `create-worker` include it).
  - `web`: test-only hardening (fake timers in the copy-reset test, a 15 s test timeout).

### Patch Changes

- Updated dependencies [53374a7]
  - @rexezuge/tooling@1.17.0
  - @rexezuge/identity@1.17.0

## 1.16.0

### Patch Changes

- @rexezuge/identity@1.16.0
  - @rexezuge/tooling@1.16.0

## 1.15.0

### Minor Changes

- 5d7cbaf: Fixes from the first consumer migration (the TOTP-Generator pilot).

  **`@rexezuge/tooling`**

  - `prepare-wrangler` is manifest-driven for KV: the new `features.kv { bindings, namespaceNames? }` lists the bindings to add and provision, and a repo without it gets **no** KV binding or namespace (it used to get a phantom `CACHE`). `features.web.buildScript` names a root script CI and CD run to build the SPA, and `features.web.pagesProject` names the Pages project (then the `CLOUDFLARE_PAGES_PROJECT_NAME` variable, then `<name>-web`). The JSON schema and validator carry all three.
  - The `web` tsconfig preset is ES2022 + `DOM`, `DOM.Iterable`, aligned with the base (it was ES2020 and broke SPAs that type-check shared packages).
  - Vitest: `DEFAULT_WORKSPACE_PACKAGES` includes `contracts` and is exported from `@rexezuge/tooling/vitest`; when the manifest declares `layers`, the workspace aliases are derived from `layers[].package` / `dir` instead.
  - Lint: new family rule `rexezuge/todo-format` (`TODO(<scope>): <text>` passes; a bare `TODO`/`FIXME` is an error) replaces `sonarjs/todo-tag` and `sonarjs/fixme-tag`, which are turned off.
  - The Dependabot template documents that CI auto-merges the `kit`, `toolchain` and `cloudflare` groups.

  **`@rexezuge/cli`**

  - `sync --write` never rewrites a `link:`, `file:` or `workspace:` `@rexezuge` specifier, writes **exact** versions into the catalog (not `^` ranges), and leaves a package this SDK does not publish alone and reports it. `doctor` has a new warning, `catalog.temp-link`, for a root `package.json` `link:` to a local `@rexezuge` package, and `catalog.present` / `catalog.protocol` ignore exactly those entries; links elsewhere, or to other packages, stay errors.
  - tsconfig sync writes `extends` as the first key by text edit (the rest of the file keeps its formatting) and removes `compilerOptions` entries exactly equal to what the preset sets, never a differing one.
  - Every file `sync` writes ends with exactly one newline (`.nvmrc` included).
  - `sync --write` removes unreferenced `.github/actions/setup-env` and `retry-step` (check `workflows.stale-actions`), and no other action.
  - `rexezuge manifest` publishes `webBuildScript`, `pagesProject` (the manifest's, else empty) and `pagesProjectDefault`.

  **`@rexezuge/http`**

  - `createApiApp({ sensitivePaths })` takes `string | RegExp | ((path) => boolean)`. A string is an **exact** path, a string ending in `/` or `/*` is a prefix. **Behaviour change:** a bare `'/user'` used to mean the prefix `/user/`; write `'/user/'` for that. `no-store` is guaranteed (and tested) on the IP limiter's 429, error envelopes and 404s. `sensitivePathMatcher` is exported for hand-wired `securityHeaders`.
  - 5xx log lines carry `errorName`, `errorCode` (a `ServiceError`), `requestId`, `method` and the route pattern, still never the message or stack. New `errors.reportUnhandled(error, context)` hands the raw error of a 5xx to a sink the app controls.
  - `registerContract` / `routeFromEndpoint` handlers, and `FamilyRoute.handleRequest`, may return a value or a promise (`MaybePromise`).

  **`@rexezuge/create-worker`**

  - The scaffolded catalog pins `@rexezuge/*` to the exact version, like `sync`.

  **`@rexezuge/web`**

  - A test pins that `createContractClient` and `@rexezuge/contracts` add no zod to a SPA bundle; zod arrives through the app's own contract module (documented in the contracts README, with the `zod/mini` trade-off).

  **CI** (`worker-ci.yml`, `worker-cd.yml`): the SPA builds through `pnpm --filter <web> run build` or the manifest's root `buildScript`; Dependabot auto-merge reads the group from `dependabot/fetch-metadata` (SHA-pinned), covers `kit`, `toolchain` and `cloudflare`, and never merges a major.

- 5f1b7a3: The family's reusable GitHub workflows (RFC 0001, "Repo workflows"). The SDK repository now ships `on: workflow_call` pipelines that a consumer calls instead of copying: `worker-ci.yml`, `worker-cd.yml`, `backup-d1.yml`, `backup-main.yml` (the same file the SDK runs on its own schedule), `version-update.yml` and `upstream-sync.yml`. They are consumed as `Rexezuge-CloudflareWorkers/SDK/.github/workflows/<name>.yml@v1`; the owner moves the `v1` tag after each release (`publish.yml` does it, guarded to the released major). See `docs/workflows.md`.

  **The `v1` tag has to exist before a caller can run.** Until the owner creates it, `rexezuge sync --write` produces callers that fail to resolve.

  - **Features drive jobs.** A `plan` job runs `rexezuge manifest --json`; migrations, locales, integration, web-tests and SPA jobs switch on the manifest and the repo's scripts. Strict gates always run and have no input to turn them off: format, lint, typecheck, test with coverage, god-files and `rexezuge doctor --strict`. The open side is the `extra-gates` input (one command per line, each its own job), plus `node-version`, `coverage`, `locales-args`, `web-filter` and, for CD, `worker-configs`, `pages-dir`, `pages-wrangler-template` and `pre-deploy`.
  - **CD** deploys the SHA CI approved: `rexezuge prepare-wrangler`, `init-secrets`, `wrangler d1 migrations apply <manifest binding>`, the SPA build, a dry run, the worker(s), then Pages.
  - **One dispatch event, `upstream-sync`.** It replaces `Upstream Sync`, `Upstream Sync Integration` and `Upstream Sync Deployment`; the deploy leg is `client_payload.stage: deploy`. Existing forks must re-run `rexezuge sync --write` so CI and CD callers listen for it.
  - Every third-party action is pinned to a commit SHA with its release in a comment; SDK composite actions are referenced as `Rexezuge-CloudflareWorkers/SDK/.github/actions/<name>@v1`. Dependabot auto-merge covers the `kit`, `toolchain` and `cloudflare` groups (patch and minor only), decided by the Dependabot group.

  **`@rexezuge/cli`**

  - `rexezuge manifest [--json]`: the validated manifest and the plan derived from it.
  - `rexezuge backup d1 check|resolve-target|encrypt|upload s3|upload webdav`: the steps of `backup-d1.yml`, wrapping the tooling backup helpers (the `aws` and `rclone` uploads and the retention prune included).
  - `rexezuge sync` writes callers with the permissions the called jobs need, the `upstream-sync` triggers, and a `backup-d1` cron of `15 4 * * *`.

  **`@rexezuge/tooling`**

  - `src/github/workflows/*` are now the six thin callers (about a dozen lines each) instead of the full pipelines; the composite action copies are gone (the reusable workflows call the SDK's own at `@v1`). The dependabot template adds the toolchain, `@vitest/*` and eslint plugin patterns and documents the catalog update.
  - `scripts/backup/encrypt-backup.ts` exports `main()` and runs only as the entrypoint; new `scripts/backup/destinations.ts` (the `<name>/production` prefix, the S3 listing parser and prune rule, the WebDAV target); `requireRetentionDays(env)` takes an optional environment.

  **`@rexezuge/create-worker`** scaffolds the new callers.

### Patch Changes

- Updated dependencies [5d7cbaf]
- Updated dependencies [5f1b7a3]
  - @rexezuge/tooling@1.15.0
  - @rexezuge/identity@1.15.0

## 1.14.0

### Minor Changes

- da414a3: The `rexezuge` CLI and the `pnpm create @rexezuge/worker` scaffolder (RFC 0001, Phase 2).

  **Two new npm packages need a manual first publish.** `@rexezuge/cli` and `@rexezuge/create-worker` are NEW packages. npm OIDC trusted publishing cannot perform a package's _first_ publish, so the owner must publish each once by hand (`npm publish --access public` from `packages/<name>` after `pnpm build`), or configure trusted publishing for both packages on npmjs.com before merging the `Version Packages` PR. Until then the `Publish` workflow fails on them. Both join the `fixed` group in `.changeset/config.json`, so they version in lockstep with the other eleven.

  **`@rexezuge/cli`** (new, dev-only; bin `rexezuge`, compiled JS on Node 24, `node:util` `parseArgs`, no heavy dependencies)

  - `rexezuge doctor [--json] [--strict]`: a family conformance report with a 0 to 100 score. 35 checks (id, severity, message, fix hint, auto-fixable): the manifest, the pnpm catalog (`catalog:` everywhere, no `overrides` pins, one version in the lockfile, SDK at least this CLI's minor), 16 known vendored copies (path plus content heuristics, not hashes), config files that must be presets, workflows that must be thin callers of `Rexezuge-CloudflareWorkers/SDK/.github/workflows/*`, required files, and the canonical scripts. The registry is open: a repo adds checks through `extensions.doctor.checks` and disables a **WARN** check, with a reason, through `extensions.doctor.disable`. ERROR checks cannot be disabled.
  - `rexezuge sync [--write]`: applies the auto-fixes (dry run by default, with a per-file summary and the score before and after): tsconfig and Prettier presets, `catalog:` and removing `overrides` pins, the `CLAUDE.md` symlink, `.nvmrc`, the canonical scripts, the one-line Pages proxy, the workflow callers. It rewrites a vendored file only when the replacement is a pure re-export and never deletes domain code.
  - The repo scripts as subcommands: `prepare-wrangler`, `init-secrets`, `migrations verify|lock`, `migrations add-identity` (writes the next numbered identity migration from `@rexezuge/identity`; refuses a repo that already has identity tables), `spa-shell ensure|verify`, `god-files`, `locales validate`. Each takes `--cwd`, exits 0 or 1, and has `--json` where it reports.

  **`@rexezuge/create-worker`** (new, dev-only; bin `create-worker`)

  - `pnpm create @rexezuge/worker <dir> --features d1,web,background,backup-d1` scaffolds the canonical repo from file templates: the catalog, presets, manifest, `createApiApp` with a `GET /user/me` contract endpoint, `CronTasksDurableObject`, the kit SPA (`createSpaI18n`, `useCurrentUser`, `createContractClient`), `@rexezuge/testing` tests, `AGENTS.md` with a `CLAUDE.md` symlink, and workflow callers. Every feature combination is tested to pass `rexezuge doctor` at 100%.

  **`@rexezuge/tooling`**

  - Every script is importable as a function and keeps its command-line behaviour: new `main(args)` exports on `ensure-spa-shell-stub`, `verify-spa-shell`, `migrations-lock`, `prepare-wrangler-config` and `init-secrets`, and `collectLocaleProblems` (the findings as data) on `validate-locales`. Each runs its CLI only when it is the entrypoint. Running a script's `.ts` file directly, or copying `scripts/`, is `@deprecated` in favour of the CLI but still works.
  - `@rexezuge/tooling/pages-proxy`: `export { onRequest } from '@rexezuge/tooling/pages-proxy'` is the whole `functions/[[path]].ts`.
  - The `plugins` option of the Vite and Vitest factories accepts what a Vite `plugins` array does (nested arrays from `@vitejs/plugin-react` and `@tailwindcss/vite`), where it used to demand a bare `Plugin` and failed to typecheck against a separately installed `vite`.
  - `eslint.ts` is split: `RepoLintConfigOptions` moved to `eslint-options.ts` (re-exported from `eslint.ts`, so imports are unchanged).
  - The five script entrypoints lost their `#!/usr/bin/env tsx` line (they export functions now); `tsx <file>` is unaffected.

  `docs/conventions.md` is the new home of the commit, branch, god-file, `null` / `undefined` and UI-copy conventions every family repo links to.

### Patch Changes

- Updated dependencies [da414a3]
  - @rexezuge/tooling@1.14.0
  - @rexezuge/identity@1.14.0
