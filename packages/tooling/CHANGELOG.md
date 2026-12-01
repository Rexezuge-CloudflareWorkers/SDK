# @rexezuge/tooling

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
  - @rexezuge/d1@2.0.0
  - @rexezuge/testing@2.0.0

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
  - @rexezuge/d1@1.23.0
  - @rexezuge/testing@1.23.0

## 1.22.1

### Patch Changes

- 09b83c7: Logging defaults: every default logging path is redacted, and the default request logger honours `LOG_LEVEL`

  - **runtime (fix)**: `AbstractScheduledTask`'s default `logger()` (the `TaskLogger`) wrote straight to `console.warn`/`console.error`. It now goes through the shared default redactor (`createLogRedactor`), the same rules as `createLogger`'s default sink. The worker bases' default `reportUnhandled` (static message plus `{ errorName, errorCode? }`) and `EmailEventsDispatcher`'s `reportUnhandled` are routed the same way. Consumers may only make this stricter, by overriding the port.
  - **runtime**: `createLogger`'s options form (`{ sink?, redaction? }`) already honoured `env.LOG_LEVEL` (default `info`, unknown values `info`) like the bare-sink form; this is now covered by tests for both forms and strict mode.
  - **http (fix)**: the default request logger, including `createApiApp({ logger: { redaction } })`, now floors at `LOG_LEVEL` read from the request `env` (then `process.env`, default `info`, unknown values `info`), as `createLogger` does. The app is built once without `env`, so the level is read per emit. The default logger therefore no longer emits `debug` unless `LOG_LEVEL=debug`. The `ACCESS` binding rejection debug line is redacted too.

- Updated dependencies [09b83c7]
  - @rexezuge/d1@1.22.1
  - @rexezuge/testing@1.22.1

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
  - @rexezuge/d1@1.22.0
  - @rexezuge/testing@1.22.0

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
  - @rexezuge/d1@1.21.0
  - @rexezuge/testing@1.21.0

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
  - @rexezuge/d1@1.20.0
  - @rexezuge/testing@1.20.0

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
  - @rexezuge/d1@1.19.0
  - @rexezuge/testing@1.19.0

## 1.18.1

### Patch Changes

- 40abfac: Fix `@rexezuge/http/hono`: a request rejected by a hardening guard (405, 413, 415, 403) was answered correctly but also reported as an unhandled rejection under `@cloudflare/vitest-pool-workers`, because the guard threw and Hono's `onError` only attached a handler a tick later. `methodGuard`, `bodyLimitGuard`, `contentTypeGuard` and `originGuard` now answer the rejection directly through `respondWithError` with the app's error options (envelope, log line, `Allow` and `Retry-After` unchanged; security headers and request id still applied), and the wrappers await the inner guard. `ERROR_OPTIONS_KEY` moves to `errorHandler.ts` (still exported from `createApiApp`).
- Updated dependencies [40abfac]
  - @rexezuge/d1@1.18.1
  - @rexezuge/testing@1.18.1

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
  - @rexezuge/d1@1.18.0
  - @rexezuge/testing@1.18.0

## 1.17.1

### Patch Changes

- 6b08f88: `init-secrets` treats a `wrangler.jsonc` that declares no `secrets_store_secrets` entries as a no-op instead of failing. A repo without Secrets Store bindings — including a fresh `create-worker` scaffold — can now finish `worker-cd.yml`, which runs the step unconditionally. Missing or malformed configs, bindings without a store or secret name, and unknown secret generators still fail.
- @rexezuge/d1@1.17.1
  - @rexezuge/testing@1.17.1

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

- @rexezuge/testing@1.17.0
  - @rexezuge/d1@1.17.0

## 1.16.0

### Patch Changes

- @rexezuge/testing@1.16.0
  - @rexezuge/d1@1.16.0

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

- @rexezuge/testing@1.15.0
  - @rexezuge/d1@1.15.0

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

- @rexezuge/d1@1.14.0
  - @rexezuge/testing@1.14.0

## 1.13.0

### Minor Changes

- 0701a92: Tooling presets and the testing package (RFC 0001, Phase 3): the family manifest, strict lint rules, shared tsconfig and Prettier presets, and one home for the test doubles.

  **New packages need a manual first publish.** `@rexezuge/contracts` (added by `web-contracts.md`, the previous changeset) and `@rexezuge/testing` (this one) are NEW npm packages. npm OIDC trusted publishing cannot perform a package's _first_ publish, so the owner must publish each once by hand (`npm publish --access public` from `packages/<name>` after `pnpm build`), or configure trusted publishing for both packages on npmjs.com before merging the `Version Packages` PR. Until then the `Publish` workflow fails on them.

  **`@rexezuge/tooling`**

  - `.rexezuge.jsonc`, the family manifest, at `@rexezuge/tooling/manifest`: `name`, `scope`, `features` (`d1`, `web`, `background`, `backupD1`, `durableObjects`, `queues`, `workflows`, `email`, `android`), `layers` (named layers with `mayImport` / `typeOnly` / `forbid` / `http` / `browser`), `quality` (`coverage` floor; `godFiles` limits that may only be **lowered** below 300 / 400) and a free-form, namespaced `extensions`. `loadManifest(root)`, `parseManifest`, `validateManifest` (closed schema, every problem reported with its field path) and a shipped `manifest.schema.json` for `$schema` completion.
  - `defineRepoLintConfig` loads the manifest automatically (`manifest: false` ignores it). `scope` becomes optional when a manifest supplies it. A manifest's `layers` replace the canonical layer table, which encoded consumer paths (`packages/webdav`, `git-protocol`, `dav-store`, `apps/api`, `apps/web`); without `layers` the legacy table still applies, and `projectDirs` is `@deprecated`. New `httpDirs` option.
  - **Strict lint rules, on by default**, waivable only per file: no `console.*` outside `apps/web` and scripts (`createLogger`), no `hono` / `chanfana` outside `apps/api` and `http` layers (`createApiApp`), no `jose` (`accessAuth`), no `uuid` / `nanoid` (`UUIDUtil`), and no hand-built `{ Exception: { Type } }` envelope (the error mapper). Each message names the kit API. This can fail an existing repo's lint on upgrade: declare `http: true` layers or add a reasoned per-file disable.
  - `defineUnitVitestConfig` / `defineRepoVitestConfig` default `thresholds` to the manifest's `quality.coverage`; `check-god-files` reads `quality.godFiles`.
  - Presets: `@rexezuge/tooling/tsconfig/base.json`, `worker.json`, `web.json`, and `@rexezuge/tooling/prettier` (`"prettier": "@rexezuge/tooling/prettier"`).
  - The Vitest factories alias `cloudflare:workers` to `@rexezuge/testing/cloudflare-workers` when the repo has no `test/mocks/cloudflare-workers.ts` of its own. `@rexezuge/tooling/test/mocks/cloudflare-workers` stays as a `@deprecated` re-export. `tooling` now depends on `@rexezuge/testing`.

  **`@rexezuge/testing`** (new, dev-only)

  - The superset `cloudflare:workers` mock (`DurableObject`, `RpcTarget`, `WorkflowEntrypoint` with a no-op `run`), `createMemoryD1()` (a statement-recording fake with programmable answers, not a SQL engine), `createMemoryKv({ now })`, `FixedClock` / `FixedIdGenerator`, `forgeAccessJwt` + `accessJwksFetch` + `forgeAccessRequest`, `createTestApp` / `requestJson`, `resetAllForTests`, and the `/testing` seams of `http` and `runtime`.

### Patch Changes

- Updated dependencies [0701a92]
  - @rexezuge/testing@1.13.0
  - @rexezuge/d1@1.13.0

## 1.12.0

### Patch Changes

- @rexezuge/d1@1.12.0

## 1.11.0

### Patch Changes

- Updated dependencies [e68a1f8]
  - @rexezuge/d1@1.11.0

## 1.10.0

### Patch Changes

- b4896ef: SDK hygiene (RFC 0001, Phase 0).

  **`@rexezuge/http` and `@rexezuge/runtime`: a `/testing` subpath.** The test seams
  `resetRateLimitForTests` and `getRateLimitBucketCountForTests` (http), and
  `resetBreakerForTests` and `resetLogLevelForTests` (runtime), are exported from
  `@rexezuge/http/testing` and `@rexezuge/runtime/testing`. The root-barrel names
  still work, but they are `@deprecated` and will be **removed in 2.0**. To migrate:

  ```ts
  import { resetRateLimitForTests } from '@rexezuge/http/testing';
  import { resetBreakerForTests, resetLogLevelForTests } from '@rexezuge/runtime/testing';
  ```

  **`@rexezuge/http`: `hono` and `chanfana` are optional peer dependencies.** The
  package never imported either, because its context types are structural. It
  used to list both as hard dependencies, so every consumer got a second, pinned
  copy. Now the app supplies its own. `jose` is the only third-party runtime
  dependency.

  **`@rexezuge/tooling`: the `backup-main.yml` template is complete again.** It
  had been truncated after the secrets check. The Azure DevOps and GitLab mirror
  jobs are restored and hardened:

  - `if`/`else` instead of `A && B || C`
  - secrets passed through `env`, never interpolated into the script
  - the SSH key written with `printf '%s\n'` into a file `install -m 600` creates
  - `StrictHostKeyChecking accept-new` instead of `no`

  The README now lists `upstream-sync.yml` and no longer mentions a nonexistent
  `backup/retention.ts`.

  **Every package: coverage floors.** Each package has a `vitest.config.mts` and a
  `test:coverage` script. Its thresholds are the coverage measured today, rounded
  down. Nothing in the published `dist` changes for d1, errors, i18n, identity,
  shared or web.

- Updated dependencies [b4896ef]
  - @rexezuge/d1@1.10.0

## 1.9.4

### Patch Changes

- @rexezuge/d1@1.9.4

## 1.9.3

### Patch Changes

- e5d3c72: `spaShellEmbedPlugin` resolves a relative `distIndex` against the root, and
  `ProxyEntry` can say it proxies a WebSocket.

  **The relative `distIndex`.** It resolved against the process's working
  directory rather than the `root` the plugin was given, and under
  `pnpm --filter … build` the working directory is the _package_ directory
  rather than the repository root — so a consumer naming the built file
  relative to the root it had just been given wrote nowhere. The plugin then
  reported "dist/index.html not found, skipping", which is also what a
  genuinely fresh checkout prints on its first build, so the two are
  indistinguishable in the log and the worker keeps serving the _previous_
  shell: the SPA ships yesterday's JavaScript with nothing in the build log
  to explain it. A relative path now resolves against the root, exactly as
  `path` already did.

  **The WebSocket proxy.** `ProxyEntry` had no way to say that a path carries a
  WebSocket. Vite's `server.proxy` needs `ws: true` for such an entry, and
  without it the handshake is proxied as an ordinary request and the socket
  never opens — so a consumer with a live-update or realtime endpoint could not
  express its dev proxy through this table at all.

- e5d3c72: `defineRepoLintConfig` works on `eslint-plugin-unicorn` v78.

  v78 dropped the `flat/`-prefixed aliases and exports the flat configs
  directly, so `configs['flat/recommended']` is `undefined` there — and the
  config object built around it is `undefined` too, which ESLint rejects
  outright with "Unexpected undefined config". The factory therefore only
  worked on the major it was written against, while the peer range said
  `^76.0.0` and every repo in the family had moved to 78.

  The preset is now read from whichever spelling the installed major
  publishes, and the peer range admits both. The rest of the config is
  unchanged: this is the same rule set, reachable on the version the family
  actually runs.

- @rexezuge/d1@1.9.3

## 1.9.2

### Patch Changes

- a71789d: The run-from-disk scripts compare `import.meta.url` against `pathToFileURL(process.argv[1])`, which **never matches under pnpm** — so every one of them exited 0 having printed nothing.

  `process.argv[1]` is whatever the caller typed: `node_modules/@rexezuge/tooling/dist/scripts/check-god-files.js`, a **symlink** into the content-addressed store. `import.meta.url` is always the realpath, because the ESM resolver follows links. The two strings differ by exactly the symlink, the guard never fired, and the script below it never ran.

  That is the worst shape a gate can fail in — it looks green. A consumer adopting `validate-locales` would have had a locale gate that passed with a key missing from eleven bundles, and one adopting `check-god-files` a god-file guard that reported nothing over the limit, both silently, on every run.

  Found by AWS-AccessBridge, which swapped its own `validate_locales.ts` for this one and found the replacement stopped reporting the two failures the original reported on the same tree. It reproduces exactly:

  ```console
  $ echo '{"common":{"save":"Speichern","__probe":"x"}}' > …/de/translation.json
  $ node node_modules/@rexezuge/tooling/dist/scripts/validate-locales.js apps/web/src/locales
  $ echo $?
  1          # expected; a missing key in eleven bundles
  ```

  Fixes all four guarded scripts — `check-god-files`, `spa-shell`, `validate-locales`,
  `verify-migrations` — through one shared `isEntrypoint` helper, because a shared
  helper is what makes the next script correct instead of a fifth copy of the same
  comparison. It resolves **both** sides through `realpathSync`, and a path that
  does not resolve is not the file that is running rather than a throw.

  The three scripts that self-execute unconditionally (`ensure-spa-shell-stub`,
  `prepare-wrangler-config`, `migrations-lock`) carry no guard and were never
  affected.

  `--tags`, the advisory severity model and the unused-key sweep from 1.8.0 are
  unaffected and work as documented once the guard fires.

- ccd9a6d: `provisionWranglerResources()` takes the KV binding → namespace map as an optional argument, so a consumer whose namespaces are named differently from the derived `<worker>-<binding>` convention can provision them instead of forking the script.

  A repo whose KV namespace is `record-provider-record-cache` under the `RECORD_CACHE` binding could express neither fact before this: the binding is not `CACHE`, and the namespace is not the derived `records-provider-record_cache`. Running the kit's provisioning on it added a stray `CACHE` binding, created a fresh empty namespace for it, and left the existing namespace — the one holding the data — unread. A deploy that looks configured and serves 404s.

  The map threads through `getRequiredKvBindings`, `ensureRequiredKvBindings`, `getKVNamespaceName` and `ensureKVNamespace`, each defaulting to the unchanged `DEFAULT_KV_NAMESPACE_NAMES`, so every existing caller — the kit's own `prepare-wrangler-config` included — behaves exactly as before.

  Also: `prepareConfigFile()` and `ensureMinimumConfigVersion()` name the template and config they actually used, displayed relative to the working directory, instead of the hardcoded `apps/api/wrangler.template.jsonc`, which is only the right answer for a consumer that took the default path.

- @rexezuge/d1@1.9.2

## 1.9.1

### Patch Changes

- @rexezuge/d1@1.9.1

## 1.9.0

### Minor Changes

- cb32612: FEAT(tooling): Add `includeIndexBarrels` To The Vitest Factories

  `defineUnitVitestConfig` and `defineRepoVitestConfig` exclude `**/index.ts`
  from coverage, on the reasoning that a re-export barrel carries no logic of its
  own. That reasoning is wrong for a barrel nothing imports: that file is not
  unexercised logic, it is dead weight, and excluding it is precisely what hides
  it.

  `coverageExclude` cannot express the opt-back-in, because it is _merged_ with
  the canonical set rather than replacing it — so the repos that wanted barrels
  counted had no way to say so, and could only fork the whole config to get it.

  `includeIndexBarrels: true` lifts that one glob and leaves the rest of the
  canonical set alone. It defaults to `false`, which is today's behaviour,
  unchanged for every repo that never asked.

### Patch Changes

- @rexezuge/d1@1.9.0

## 1.8.2

### Patch Changes

- 35c82a1: Added `AbstractScheduledTask#describeFailure`, so a consumer can redact an
  error's message before it is persisted to its run-record table.

  The Template Method wrote `error instanceof Error ? error.message : String(error)`
  straight into `failRun`. That is right for a console log and wrong for a row a
  **user reads back**: task-run history is surfaced through an authenticated
  route, so a failure whose message carries a bearer token, an OAuth token or a
  signed action URL writes credential material into the database and hands it to
  whoever loads that screen.

  The kit cannot do the redaction itself — `runtime` is the DI and platform layer
  and taking a dependency on the logging packages that carry those rules would
  invert the package graph — so the seam belongs here. Overriding it routes the
  value through the consumer's own redactor:

  ```ts
  protected override describeFailure(error: unknown): string {
    return ErrorSanitizationUtil.sanitizeErrorForLogging(error);
  }
  ```

  Without the seam the only options were to accept an unredacted persisted
  message or to keep a private copy of the whole Template Method. Five of the
  seven repos this file was converged from have exactly that redactor, so all five
  were carrying a duplicated base class.

- Updated dependencies [35c82a1]
  - @rexezuge/d1@1.8.2

## 1.8.1

### Patch Changes

- be338b5: Fixed `spaShellEmbedPlugin` silently skipping the SPA shell when `root` or
  `distIndex` was given as a **file-URL string**.

  Both options are typed `string | URL` and documented as "a file URL or a path",
  and `new URL('.', import.meta.url).href` — the first shape a config file reaches
  for — is a file-URL string. The internal normaliser ran `pathToFileURL` on it
  unconditionally, which treats its argument as a filesystem path and produces
  `file:///<cwd>/file:/srv/app`. Every path built on top of that resolves into a
  directory named after the scheme.

  The failure is not loud. The plugin prints `dist/index.html not found,
skipping` — which is also what a genuinely fresh checkout prints on its first
  build — and the consumer's worker then keeps serving the **previous** shell, so
  the SPA ships yesterday's JavaScript with nothing in the build log to explain
  it. `root` is also documented to default to `process.cwd()`, which under
  `pnpm --filter … build` is the _package_ directory rather than the repo root, so
  a consumer who relied on that default was already writing into the wrong tree.

  `root` and `distIndex` are now parsed when they are already a `file:` URL and
  converted only when they are genuine filesystem paths. Both spellings work, and
  three cases cover it.

- Updated dependencies [be338b5]
  - @rexezuge/d1@1.8.1

## 1.8.0

### Minor Changes

- 2503d3d: `defineRepoLintConfig` now keeps **every** ban for a directory, and
  `validate-locales` gained the two application-side checks the script's
  neighbours in this repo already had. The first is a defect that made the layer
  table describe a gate that was not running.

  ## One config object per directory, not per layer

  Flat config merges every matching config object and resolves each rule name by
  **last entry wins** — so two entries with the same `files` glob do not
  accumulate, the second replaces the first's rule outright. `restrictedImports`
  emitted one entry per `LayerBan`, and `apps/api` carries four rows in the
  canonical table: the DAO boundary plus one per direct-client package. Only the
  last survived. The DAO ban and the `provider-clients` ban were silently dropped
  in every consumer, and a consumer's own `extraLayers` entry for the same
  directory overwrote the canonical one just as thoroughly.

  `no-restricted-syntax` merges the same way, so the dynamic-`import()` guard had
  the identical hole.

  Entries are now grouped by `dir` and merged at the **pattern** level rather than
  the layer level, because the two things a layer carries do not merge: each group
  keeps its own `message`, and `allowTypeImports` belongs to a group — `apps/api`
  may type its filters against DAO shapes but may not reach `provider-clients` even
  as a type. One object per directory, every pattern inside it.

  This could not have been caught by asserting a rule exists for a directory: the
  surviving rule does exist. The test asserts every ban in the table survives the
  merge, on the merged result.

  ## `validate-locales`: advisory severity, unused keys, declared tags

  `LocaleProblem` gains `advisory`, and a base key no `t()` call site reaches is
  reported without failing the run. It is the one thing that catches a call site
  deleted or renamed without its key — which keeps a translator re-translating a
  string no user will ever see — and it is also the ordinary state of a bundle
  running ahead of its UI, which no gate should block. A **bundle-lacking** `t()`
  key stays fatal: it renders the inline default for every user in every language
  and is actionable in the same commit.

  Keys under a dynamic prefix (``t(`nav.${item}`)``) are never reported unused.
  They cannot be resolved statically, so the honest answer is "unknown", and an
  `unknown` reported as `unused` is what makes a gate useless.

  `--tags=<file>` cross-checks a declared `SUPPORTED_LANGUAGES` /
  `SUPPORTED_LOCALES` array against the bundle directories in both directions, and
  **fails** on a mismatch. It is a separate flag because a repo can declare its
  tags in a file the call-site scan never walks — and a directory of bundles in
  perfect agreement with no matching declaration is exactly the state every
  bundle-to-bundle check reports as healthy. A declared tag with no directory is
  worse still: a runtime `import.meta.glob` lookup throws the moment that language
  is chosen, which is a support ticket and not a build failure.

### Patch Changes

- @rexezuge/d1@1.8.0

## 1.7.2

### Patch Changes

- d212599: Re-export `KIT_DEDUPE` and `KIT_NO_EXTERNAL` from the `/vitest` sub-barrel.

  Both were on the package root only, while `defineUnitVitestConfig` — the factory
  in that sub-barrel — already used both internally. So a consumer configuring
  **Vite** reached for `@rexezuge/tooling/vitest`, the natural path for the same
  resolver constants, and the SPA build died at config-load with
  `does not provide an export named 'KIT_DEDUPE'`.

  Found by Edge-Sonic, which adopts both `defineUnitVitestConfig` and a Vite
  config. It cannot have been caught by this package's own suite: the constants are
  imported _into_ `vitest.ts`, so they resolve for every test here regardless of
  what the barrel exports to a consumer. The failure is a packaging one, and it
  survives until someone installs the tarball instead of running the working tree.

  This is the same class as shipping `src/` in `files` while the exports map made
  it unreachable — a capability the package documents and does not deliver.

- @rexezuge/d1@1.7.2

## 1.7.1

### Patch Changes

- Updated dependencies [6da3828]
  - @rexezuge/d1@1.7.1

## 1.7.0

### Minor Changes

- f1c78b0: Give the kit the behaviour three of its consumers had to keep a fork for, and
  fix four places where the kit's own documentation described something the code
  did not do.

  Every item below was carried by a consumer copy that was measurably better, or
  by a comment in this repo that did not match the file it sat above. The rule is
  unchanged — **the kit follows the best design; consumers adapt** — and these
  are the cases where "adopt the kit as it stands" would have cost a consumer a
  defect fix.

  ## `@rexezuge/d1`

  **`BaseDAO` now accepts a subrequest meter.** The constructor takes an optional
  `SubrequestMeter` (defaulting to `UNMETERED_SUBREQUESTS`), charges once per
  logical statement, and exposes `protected get subrequests` so a DAO that
  constructs another DAO cannot drop it. The class doc already claimed "subrequest
  accounting is an injectable port" while the constructor took `database` and
  nothing else — so a consumer metering every statement in its D1 layer had to fork
  the whole base class to do it, which is what Edge-Sonic did for 340 lines. The
  charge is per logical statement rather than per attempt: a retried statement is
  one statement the platform refused once and then answered, and charging per
  attempt would make the ceiling track the fault rate instead of the work.

  **Write accounting.** New `TrackedStatement` (a prepared statement with the SQL
  that produced it — the platform's `D1PreparedStatement` carries no `sql`, so
  there was nowhere to read it from), `runTracked` / `runTrackedBatch` returning a
  `WriteResult { changes, billedRows }`, and the `statementTable` parser that reads
  the write verb's table out of the SQL.

  `billedRows` is a **port, not an implementation**: `billedRowsForTable` is supplied
  by whoever owns the migrations, because D1 bills a write as the table row _plus
  every index entry it rewrote_ and the multiplier is a property of the schema. The
  package owns the accounting shape; the consumer owns the table. It is `null` —
  absent, not zero — when no port is configured, so the type forces a caller to
  notice that nothing is being accounted rather than reporting a confident `0`. A
  batch with one unaccountable statement reports `null` for the whole batch rather
  than a partial figure, which is the one that reads as complete.

  Also `fitToSubrequestBudget` (how many may I issue) and `assertSubrequestBudget`
  (may I issue all of these, refusing with `SubrequestBudgetExhaustedError`).

  **The D1 daily-allowance refusal is now a first-class answer.** New
  `DAILY_LIMIT_PATTERN`, `isD1DailyLimitError(error, nowMs?)`, `nextMidnightUtc`
  and the `D1DailyLimit` type. It is tested _before_ both pattern lists, so a spent
  allowance can never be classified retryable by a future pattern. `resetsAt` is
  always strictly in the future for the clock that computed it — a pause whose reset
  has passed is a pause of zero length, and a chunk that returns immediately re-runs
  its whole failure path at the alarm's rate. The pattern accepts `’` as well as
  `'`: a message arriving with a typographic apostrophe is still a refusal that
  cannot change for hours, and matching only the straight one answered "transient,
  retry".

  **`too many SQL variables` is now non-retryable.** `/too\s+many/i` is in the
  retryable list, so a bind-ceiling refusal — a deterministic query-shape defect
  fixed by batching, not by waiting — was retried three times with backoff, on a
  statement that fails identically for ever.

  ## `@rexezuge/runtime`

  **`createLogger` reads the level per emit.** It captured the level in the
  constructor, and both loggers a repo holds at module scope — this file's
  `KvCache` and a consumer's embedded-art facade — are constructed when the isolate
  starts, long before a request scope exists to hand them an `env`. Their level
  could therefore only ever come from `process.env`, which workerd does not have:
  `LOG_LEVEL=debug` shipped, was validated by nothing, and was inert. New
  `setLogLevel` is the third source in the chain, below an injected `env` and
  `process.env` on purpose, plus `resetLogLevelForTests`.

  **`EnvParser.readString` guards its input.** It cast `env` and indexed it, so a
  `null` or non-object threw a `TypeError` instead of answering "unset" — and the
  one moment a config check needs to be most forgiving, a binding missing entirely,
  was the one that could not be asked. Also adds `isValidNonNegativeInt`, which two
  repos carried and the kit did not.

  **`KvCache` has a circuit breaker and a meter.** Both came from Edge-Sonic's
  copy, which measured the degradation before writing them: a fail-soft wrapper
  alone does not help when the namespace is _hanging_, because every read still
  pays a timeout. The breaker opens after `FAILURE_THRESHOLD` consecutive failures,
  fails fast while open, and half-opens after `COOLDOWN_MS`. New
  `resetBreakerForTests`, `FAILURE_THRESHOLD` and `COOLDOWN_MS`. The meter is a
  constructor dependency typed structurally against the new `SubrequestMeterLike`,
  because `runtime` is a zero-dependency base layer — a consumer's
  `SubrequestMeter` satisfies it unchanged, and one that does not meter anything
  passes nothing. A miss caused by no binding, or by a namespace that is down,
  spends no subrequest; charging before those tests would count a request that was
  never made.

  `KV_KEY_VERSION`, `KV_MAX_KEY_LENGTH`, `KV_MIN_TTL_SECONDS`, `sanitizeSegment`,
  `utf8ByteLength`, `PURGE_LIST_LIMIT` and `PURGE_MAX_PAGES` are promoted to the
  root barrel, so a consumer supplying its own domain registry does not have to
  reach into `kv/` for the primitives.

  ## `@rexezuge/shared`

  `isLocalhostName` is exported. It was module-private, which left one consumer
  re-implementing that exact line beside a kit call answering the other half — two
  predicates for one decision, in the same function, free to drift.

  ## `@rexezuge/http`

  **`AccessAuthError` is a `ServiceError` with status 401.** It extended `Error`,
  and its own doc comment claimed it did not. Every error boundary in the family
  asks `instanceof ServiceError` before deciding what to do, so an authentication
  failure that is not one arrived as an unexpected 500: a signed-out operator was
  told the server broke, the boundary logged every ordinary sign-out as a bug, and
  a client's "am I signed in?" probe could not tell the two apart.

  **`joseVerifier` refuses `email_verified: false`.** It returned `payload.email`
  without reading the claim, while the binding path already refused it — so one
  right answer and one wrong in the same file, and a correctly signed assertion
  that an address is _not_ verified was authenticated. That claim exists to refuse
  exactly that.

  **A rejected `ACCESS` binding is logged.** The status was already right; the
  rejection was swallowed entirely, making a misconfigured binding and a genuinely
  signed-out caller indistinguishable in the logs — and the first is an outage an
  operator can fix in a minute.

  **`Retry-After` is set on the `onThrottled` path.** The header was computed and
  then discarded when a custom dialect was supplied, so a limiter that installed
  `onThrottled` to answer in a protocol envelope silently dropped the one header
  the client's backoff depends on — and the client looked like it was ignoring a
  throttle rather than the server forgetting to say when to resume. A header the
  custom dialect already set is preserved.

  **The sweep clock moved beside the map it sweeps.** `lastCleanupAt` was
  module-level next to a per-limiter `Map`, so limiter A's sweep suppressed
  limiter B's for 30 seconds and left B holding expired keys while A's map — on the
  same clock — was clean.

  **Test seams.** `resetRateLimitForTests` and `getRateLimitBucketCountForTests`,
  plus `MAX_BUCKETS`. The bucket map was a closure local, so nothing outside
  `rateLimit()` could observe the cap or reset it — a cap nothing measures is a
  cap nothing has tested.

  **`RateLimitOptions.surface` is removed.** It was declared and never read: the
  kit has exactly one dialect, and `onThrottled` is how a second one is built. A
  field that changes nothing reads as "set this and the limiter knows what to do".
  **Migration:** pass the surface's envelope through `onThrottled(retryAfter, c)`
  instead.

  `routeBase.ts` no longer claims to ship an `IBaseRoute` chanfana shape. There
  never was one; the paragraph named a symbol a consumer could not import. The
  header now records that the chanfana half is genuinely unconverged rather than
  quietly dropping the note.

  ## `@rexezuge/web`

  **`ModalShell` renders in a portal.** Its header said it did and the component
  did not — `createPortal(…, document.body)` was in four of the five copies it
  converged from and was dropped on the way in, so a consumer inside a scrolling
  card got a clipped dialog from a file whose own documentation promised it would
  not. Falls back to an inline render when there is no `document`, which is exactly
  the previous behaviour.

  ## `@rexezuge/tooling`

  `validate-locales` now implements the three checks its header advertised:
  **empty values** (an empty string is indistinguishable from a missing key at
  runtime, so a locale can look complete in a diff and be blank on the page),
  **`{{placeholder}}` parity** (substitution is by name, so a dropped token renders
  a sentence with a hole in it and no error anywhere), and **`--call-sites=<dir>`**
  (bundle-to-bundle parity cannot see a key the application uses and the bundle
  lacks — with one shipped language the whole per-tag body is skipped). A `t('key',…)`
  default that disagrees with the bundle **fails**: one of the two is a bug, and the
  default is the one that renders verbatim the day the key goes missing.

  Call sites with computed keys are skipped rather than guessed at; a finding nobody
  can act on trains people to ignore the report. `flatten` now returns values as
  well as keys, which is what the placeholder check reads.

  ## What adoption surfaced, once a consumer actually took the packages

  Everything above was found by reading. Everything below was found by **adopting** —
  by Edge-Sonic, whose two remaining forks were the largest in the family. Each one is a
  place where "adopt the kit as it stands" would have cost a consumer a defect, or made the
  kit's own documented workflow impossible.

  ## `@rexezuge/d1`

  **`executeWithRetry` no longer reads `.success` off a `null`.** A result with **no**
  `success` member is a success. That is not hypothetical: `first()` answers `null` when
  there is no row, and `null` is the platform's own "no row, not an error" — the convention
  this package, `KvCache` and every layer above them share. Reading `.success` off it threw
  `Cannot read properties of null`, which turned every optional lookup into a
  `DatabaseError`. The test is now "a result that _says_ it failed", so `undefined`, `null` and
  a plain wrapped value all pass straight through.

  **`BIND_CEILING_PATTERN` is a pre-check, not a `NON_RETRYABLE_PATTERNS` row.** The first
  version of this change put it in the non-retryable list — where it could never win, because
  retryable is consulted first by design and `/too\s+many/i` is in it. `too many SQL
variables` therefore still retried three times with backoff, for ever, on a statement that
  fails identically each attempt. It is now checked before both lists, alongside the
  allowance pattern, and exported.

  ## `@rexezuge/runtime`

  **`tryGetRequestScope` and `SCOPE_MISSING_MESSAGE`.** A consumer whose route wants to react
  to the absence of a scope — rather than let it propagate — had exactly one option: copy the
  message out of the throw and compare strings against it across a package boundary. Reword
  the message and the branch silently stops matching, which is the one direction that produces
  no error anywhere. `tryGetRequestScope` is the answer checked by construction;
  `SCOPE_MISSING_MESSAGE` is for a caller that must react to the _specific_ failure.

  **`KvCache` is generic over its domain table.** `KvCache` now takes
  `KvDomains<D>` (defaulting to the kit's), and `buildKvKey` / `clampTtl` take it as an optional
  trailing argument. The registry was a closed union of the three domains the family shares,
  which made the whole cache unusable by any repo whose vocabulary is not that one — and the
  **policy** in that table is per-repo by definition: a cache holding artwork keyed by a
  file's mtime cannot share a lifetime with a cache of session profiles. Adopting the shared
  table under different names silently shortens a week-long cache to two minutes, with no error
  anywhere. What does **not** become open is the union: a consumer's registry is still a closed
  `Record<D, KvDomainDef>` over its own names, so a typo is still a throw rather than a new
  prefix. `KvCache<D>` also exposes its registry as `keyspaces`.

  **`getBytes` / `putBytes`, the metadata-free binary path.** `getBinary`/`putBinary` require
  an etag, because an entry that has an upstream entity to quote one for should carry it. A
  cache of _derived_ bytes — an extracted image, a rendered thumbnail — has no such entity, so
  its entries legitimately carry no metadata and `getBinary` answers `null` for all of them.
  Making every binary cache invent an etag to satisfy the reader is the wrong direction.

  **`KvPutOptions` is exported from the root barrel**, with the rest of the KV types.

  ## `@rexezuge/identity`

  **`UserEmailDAO` takes an optional `SubrequestMeter`.** It called `super(database)`, so a
  consumer whose every other statement is charged could not meter this one. A DAO that charges
  nothing does not under-report loudly — it spends a subrequest the ceiling never saw, and the
  failure surfaces as the platform terminating an invocation with no application error and
  nothing in the suite red.

  ## `@rexezuge/shared`

  **`timingSafeEqualStrings`.** Three repos carried a correct copy; the duplication is the
  defect, because three copies of a security primitive is three places for the next person to
  add an early return "just for the length check" — and that early return reintroduces exactly
  the leak the function exists to close. Not a password hash, and not a substitute for a KDF's
  own compare; both are stated in the header.

  ## `@rexezuge/http`

  **`RateLimitContext` gained `req.query` and `env`.** Both are needed by the extension point
  the kit already provides. `onThrottled` is how a caller answers in a dialect its own clients
  parse — and the Subsonic envelope is chosen by `?f=` and its callback name by `?callback=`,
  so a caller building one has to read both; without `query` the only route was a cast.
  `max` is a **resolver**, and a budget that comes from configuration has nowhere else to read
  it from. Both are optional, and both are absent on the canonical dialect's path.

  ## `@rexezuge/tooling`

  **`KIT_DEDUPE`, and it fixes the `link:` workflow this repo documents.** `@rexezuge/web`
  declares `react`, `react-dom` and `lucide-react` as peers, which under a registry install
  means neither package carries its own copy — so the two sides already agree. A `link:`
  install breaks that: the symlinked package directory has its own `node_modules`, and with
  `@rexezuge/*` inlined into Vite's pipeline the kit's React wins for its own imports while the
  consumer's wins for the app's. Two Reacts is not a warning — `useState` reads a module-level
  dispatcher only one of them initialises, so every hook inside a kit component throws
  `Cannot read properties of null (reading 'useState')`, and the failure names the kit rather
  than the install layout. `resolve.dedupe` points the bare specifier at one copy, and
  `KIT_DEDUPE` is exported for a consumer's own Vite config to use.

  **`./src/*` is reachable through `exports`.** The package lists `src` in `files` precisely so
  its scripts can "be run from disk with `tsx`" — and the exports map made that unreachable. A
  consumer adopting a script could not import another one it depended on.

  **`cli-args` and `wrangler-table` are portable under `noUncheckedIndexedAccess`.** Two index
  reads were typed as total, which is true in this package's own tsconfig and false in a
  consuming repo's. A script that only typechecks in its author's repository is a script a
  consumer cannot adopt.

### Patch Changes

- Updated dependencies [f1c78b0]
  - @rexezuge/d1@1.7.0

## 1.6.1

### Patch Changes

- @rexezuge/d1@1.6.1

## 1.6.0

### Patch Changes

- @rexezuge/d1@1.6.0

## 1.5.2

### Patch Changes

- @rexezuge/d1@1.5.2

## 1.5.1

### Patch Changes

- cbbffa1: Fix `defineRepoLintConfig` ordering: the sonarjs `recommended` preset was assembled between `UNICORN_RULES` and the rules it relaxes, re-enabling six deliberate family offs (`void-use`, `different-types-comparison`, `use-type-alias`, `redundant-type-aliases`, `no-nested-assignment`, `no-all-duplicated-branches`) as errors in every consumer. Both presets now assemble before the off-blocks.
- @rexezuge/d1@1.5.1

## 1.5.0

### Patch Changes

- @rexezuge/d1@1.5.0

## 1.4.0

### Minor Changes

- 60a53e7: Add a root ESLint gate and ship minified `dist` JavaScript.

  **ESLint.** New root `eslint.config.mjs` built on
  `@rexezuge/tooling`'s `defineRepoLintConfig` (the converged family config
  distilled from AWS-AccessBridge and the sibling repos), with `scope:
'@rexezuge'` and kit-specific `extraLayers` for this repo's dependency
  graph: `errors`, `shared`, `runtime` and `i18n` stay zero-dependency base
  layers, `d1` may only reach `errors` and `shared`, `identity` may only
  reach `d1`, `errors` and `shared`, `http` and `web` may only reach `errors`
  and `shared`, and `tooling` stays dependency-free except `d1`. `hono` and
  `chanfana` are banned outside `http`, and `react-i18next` is banned in
  `web` (labels are props, never `useTranslation`). `lint:check` joins the
  `checks` chain and CI as a gate.

  **Minified dist.** Every package builds with `tsc -p tsconfig.json &&
node ../../scripts/minify-dist.mjs`, so the published `dist/*.js` is
  esbuild-minified (ES2022, external sourcemaps kept) while `*.d.ts` is
  untouched. Smaller downloads and smaller Workers bundles for consumers,
  with no API change.

### Patch Changes

- Updated dependencies [60a53e7]
  - @rexezuge/d1@1.4.0

## 1.3.0

### Minor Changes

- 4c5342c: Make the published `dist` Node-importable and let the config factories express
  every family layout, so all nine repos can adopt them with no per-repo fork.

  **Node-importable `dist`.** Every package now builds with
  `rewriteRelativeImportExtensions` and writes its relative imports with explicit
  `.ts`/`.tsx` extensions, so `tsc` emits `./x.js` — the extensionless
  `./x` specifiers Node's ESM loader rejects are gone from the whole kit, not
  just `tooling`. `dist/eslint.js` (and every other entry) imports under plain
  Node again, which unblocks `defineRepoLintConfig` in consumers. The six
  ESLint plugin packages the lint factory imports are now declared
  `peerDependencies`, so a consumer install carries them.

  **Family-superset boundaries.** `layerBans()` covers the union across all nine
  repos — `provider-clients`, `webdav`/`dav-store`, `git-protocol`/`git-service`
  — plus a per-client `apps/api` alternative (`backend-services`,
  `webdav` + background RPC, `git-protocol` + background RPC). A repo without a
  domain package never triggers its ban, so no repo needs `extraLayers` for a
  known package.

  **Composable vitest core.** New `workspaceAliases()` (`vitest-aliases`)
  generates the `@scope/* → src` table plus the `cloudflare:*` mocks and the
  `@/`/`~/` prefixes from `scope`; `KIT_NO_EXTERNAL` keeps `@rexezuge/*` inside
  Vite's pipeline by default. `defineUnitVitestConfig` and
  `defineWebVitestConfig` accept `scope`, `packages`, `mocks`, `include`,
  `exclude`, `setupFiles`, `serverDepsInline` and `noExternal`, and the web
  factory accepts `environment: 'jsdom' | 'happy-dom'` with `@/` + `~/` both
  meaning the SPA. New `defineRepoVitestConfig` (`vitest-repo`) composes the two
  halves as `projects` in one file with one root coverage gate, and new
  `defineIntegrationVitestConfig` (`vitest-integration`) covers the workerd
  suites (plugin/pool/defines pass through) and the `node:sqlite` shape.

### Patch Changes

- @rexezuge/d1@1.3.0

## 1.2.0

### Patch Changes

- @rexezuge/d1@1.2.0

## 1.1.0

### Patch Changes

- Updated dependencies [b5f52a8]
  - @rexezuge/d1@1.1.0

## 1.0.9

### Patch Changes

- @rexezuge/d1@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [fb7f5b2]
  - @rexezuge/d1@1.0.8

## 1.0.7

### Patch Changes

- ec1f306: Adopt the family's Prettier configuration (`.prettierrc`, `.prettierignore`, `.editorconfig`) and reformat the repository to match. `pnpm run format` rewrites in place; `pnpm run format:check` is the CI gate and the only one of the two that fails rather than repairing. The published `dist/` output is byte-identical — this is formatting and tooling only.
- Updated dependencies [ec1f306]
  - @rexezuge/d1@1.0.7

## 1.0.6

### Patch Changes

- 6502598: Fix file-system race conditions in spa-shell stub creation and migration lock writes: use atomic exclusive creation and read without pre-check.
- @rexezuge/d1@1.0.6

## 1.0.5

### Patch Changes

- 55bef94: Fix script injection in retry-step action: pass max_attempts and delay via env instead of interpolating expressions into run.
- e757e96: Pin setup-env template pnpm/action-setup to immutable commit SHA to resolve CodeQL unpinned tag alert.
- @rexezuge/d1@1.0.5

## 1.0.4

### Patch Changes

- @rexezuge/d1@1.0.4

## 1.0.3

### Patch Changes

- 984ce73: No API change. The published `dist` ships `.js.map` files whose `sources`
  point at `../src/*.ts`, but the tarballs carry only `dist/` — so every
  consumer that loads the dist through a sourcemap-aware tool (Vitest, Vite's
  dep scanner) prints "points to missing source files" for each module.
  `inlineSources` puts the source text into the maps themselves, which makes
  them self-contained: the warnings disappear and a stack trace into kit code
  now shows kit lines instead of a bare path.
- Updated dependencies [984ce73]
  - @rexezuge/d1@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [aa4210b]
  - @rexezuge/d1@1.0.2

## 1.0.1

### Patch Changes

- e9f61f8: No behavior change. `eslint.ts` was 641 lines — over the kit's own hard
  god-file limit, which the kit must meet before it asks consumers to. Split
  into three cohesive modules: the layer table (`eslint-boundaries.ts`), the
  per-rule override blocks with their provenance comments (`eslint-rules.ts`),
  and the config assembly (`eslint.ts`, now 257 lines). Same config, same 82
  tests, one `asRules` assertion where ESLint's `RuleEntry` union is narrower
  than the data shape.
- @rexezuge/d1@1.0.1
