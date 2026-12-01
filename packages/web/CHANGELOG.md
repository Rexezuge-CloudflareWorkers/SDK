# @rexezuge/web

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
  - @rexezuge/contracts@2.0.0
  - @rexezuge/errors@2.0.0
  - @rexezuge/shared@2.0.0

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
  - @rexezuge/contracts@1.23.0
  - @rexezuge/errors@1.23.0
  - @rexezuge/shared@1.23.0

## 1.22.1

### Patch Changes

- 09b83c7: Logging defaults: every default logging path is redacted, and the default request logger honours `LOG_LEVEL`

  - **runtime (fix)**: `AbstractScheduledTask`'s default `logger()` (the `TaskLogger`) wrote straight to `console.warn`/`console.error`. It now goes through the shared default redactor (`createLogRedactor`), the same rules as `createLogger`'s default sink. The worker bases' default `reportUnhandled` (static message plus `{ errorName, errorCode? }`) and `EmailEventsDispatcher`'s `reportUnhandled` are routed the same way. Consumers may only make this stricter, by overriding the port.
  - **runtime**: `createLogger`'s options form (`{ sink?, redaction? }`) already honoured `env.LOG_LEVEL` (default `info`, unknown values `info`) like the bare-sink form; this is now covered by tests for both forms and strict mode.
  - **http (fix)**: the default request logger, including `createApiApp({ logger: { redaction } })`, now floors at `LOG_LEVEL` read from the request `env` (then `process.env`, default `info`, unknown values `info`), as `createLogger` does. The app is built once without `env`, so the level is read per emit. The default logger therefore no longer emits `debug` unless `LOG_LEVEL=debug`. The `ACCESS` binding rejection debug line is redacted too.

- Updated dependencies [09b83c7]
  - @rexezuge/contracts@1.22.1
  - @rexezuge/errors@1.22.1
  - @rexezuge/shared@1.22.1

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
  - @rexezuge/contracts@1.22.0
  - @rexezuge/errors@1.22.0
  - @rexezuge/shared@1.22.0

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
  - @rexezuge/contracts@1.21.0
  - @rexezuge/errors@1.21.0
  - @rexezuge/shared@1.21.0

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
  - @rexezuge/contracts@1.20.0
  - @rexezuge/errors@1.20.0
  - @rexezuge/shared@1.20.0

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
  - @rexezuge/contracts@1.19.0
  - @rexezuge/errors@1.19.0
  - @rexezuge/shared@1.19.0

## 1.18.1

### Patch Changes

- 40abfac: Fix `@rexezuge/http/hono`: a request rejected by a hardening guard (405, 413, 415, 403) was answered correctly but also reported as an unhandled rejection under `@cloudflare/vitest-pool-workers`, because the guard threw and Hono's `onError` only attached a handler a tick later. `methodGuard`, `bodyLimitGuard`, `contentTypeGuard` and `originGuard` now answer the rejection directly through `respondWithError` with the app's error options (envelope, log line, `Allow` and `Retry-After` unchanged; security headers and request id still applied), and the wrappers await the inner guard. `ERROR_OPTIONS_KEY` moves to `errorHandler.ts` (still exported from `createApiApp`).
- Updated dependencies [40abfac]
  - @rexezuge/contracts@1.18.1
  - @rexezuge/errors@1.18.1
  - @rexezuge/shared@1.18.1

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
  - @rexezuge/contracts@1.18.0
  - @rexezuge/errors@1.18.0
  - @rexezuge/shared@1.18.0

## 1.17.1

### Patch Changes

- @rexezuge/contracts@1.17.1
  - @rexezuge/errors@1.17.1
  - @rexezuge/shared@1.17.1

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
  - @rexezuge/contracts@1.17.0
  - @rexezuge/errors@1.17.0
  - @rexezuge/shared@1.17.0

## 1.16.0

### Minor Changes

- 48d691b: Second pilot (Durable-DAV) feedback.

  - `http`: `createApiApp({ routes })` receives `{ hono }` as a second argument, the raw Hono instance at the same slot, so custom verbs (PROPFIND, MKCOL, LOCK, ...) register behind every guard and the error boundary.
  - `http`: `hardening.maxBodyBytes` also takes `{ default, paths: [{ match, maxBytes }] }` (first match wins, `sensitivePaths` matcher semantics). Streamed bodies, including JSON that chanfana parses, are capped.
  - `http`: `hardening.contentType.exclude` and `hardening.origin.exclude` carve paths out of a guard; the patterns are logged once at startup. `rateLimits[].exclude` does the same for a rule. `PathMatcher` and `pathMatcher` are exported.
  - `web`: `createApiClient` keeps the server's `Exception.Type` on `error.type` and picks the class by it when the catalog knows it (a retryable `DatabaseError` stays a `DatabaseError`). New export `serviceErrorFromResponse(response, options)` for non-JSON planes.
  - `errors`: `INTERNAL_ERROR_TYPE` (`'InternalError'`) is exported. Both 500 wire types (`InternalError` for an untyped throw, `InternalServerError` for the catalog class) are unchanged and documented.

### Patch Changes

- Updated dependencies [48d691b]
  - @rexezuge/errors@1.16.0
  - @rexezuge/contracts@1.16.0
  - @rexezuge/shared@1.16.0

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

### Patch Changes

- @rexezuge/contracts@1.15.0
  - @rexezuge/errors@1.15.0
  - @rexezuge/shared@1.15.0

## 1.14.0

### Patch Changes

- @rexezuge/contracts@1.14.0
  - @rexezuge/errors@1.14.0
  - @rexezuge/shared@1.14.0

## 1.13.0

### Patch Changes

- @rexezuge/contracts@1.13.0
  - @rexezuge/errors@1.13.0
  - @rexezuge/shared@1.13.0

## 1.12.0

### Minor Changes

- 0127e4b: Web and contracts (RFC 0001, Phase 2c): one endpoint definition for both ends, and the SPA pieces every repo still copied.

  **`@rexezuge/contracts`** (new package; `zod` 4 as an optional, type-only peer)

  - `defineEndpoint({ method, path, summary?, description?, tags?, auth: 'access' | 'apiKey' | 'public', params?, query?, body?, response, errors? })` returns a frozen, branded endpoint. Path params are typed from the template (`/user/items/:id`). A malformed path, a `:param` without a matching `params` key, a `GET` body or an out-of-range error status throws at definition. `400`/`401`/`403`/`500` are implied; `response: null` declares a `204`.
  - `defineContract({ ...endpoints })` groups them by name and refuses duplicates (same method and path), forgeries and non-identifier names.
  - `EndpointInput`, `EndpointOutput`, `EndpointServerInput`, `EndpointResult`, `PathParamNames`, `buildPath`.

  **`@rexezuge/http`**

  - Fix: `/docs` rendered blank because the strict CSP blocked Swagger UI's CDN assets. The docs path now gets `DOCS_CONTENT_SECURITY_POLICY`: the strict policy plus the exact `swagger-ui-dist@<version>/` directory chanfana loads. Every other HTML response keeps the strict policy, and no option widens it.
  - `/hono`: `registerContract(app, contract, handlers)` (the handler map must be complete, checked by type and at startup), `routeFromEndpoint` and `schemaFromEndpoint`. The chanfana schema (request, `200`/`204`, every error as the kit envelope) is derived from the endpoint, and an authenticated endpoint answers `401` when no auth middleware ran on its path. `http` now depends on `@rexezuge/contracts`.

  **`@rexezuge/web`**

  - `@rexezuge/web/i18n` (new subpath): `createSpaI18n({ supported, fallback, resources, loaders?, storageKey?, namespace?, instance?, initOptions? })` and `bundlesByTag`. These replace the ten `apps/web/src/i18n.ts` copies. `i18next` and `react-i18next` are now **optional peers**, imported only by this subpath.
  - `useSpaLanguage`: new `runtime` (`LanguageRuntime`, satisfied by `createSpaI18n`) and `persist` options, plus `status`, `pending` and `changeLanguage(tag): Promise<boolean>`. These are what kept eight local copies alive. Existing calls behave as before.
  - Fix: `resolveLanguageTag` prefers the region, then the stated or implied script, so `zh-HK`, `zh-MO` and `zh-Hant-TW` resolve to a supported `zh-TW` instead of `zh-CN`.
  - `createApiClient` round-trips the D1 session bookmark (`x-d1-bookmark`) **by default**, which is safe because it only echoes a value the server sent. The store is per client and keeps the newest bookmark. `bookmarks: false` opts out, and `createBookmarkStore()` shares one store across clients.
  - `createContractClient(contract, options)`: typed calls on top of `createApiClient` (same errors, credentials and bookmarks), with per-call `signal`/`headers` and optional `validateResponses` (fails as `BadGatewayError`).
  - `useResource(loader, deps, options?)` and `useMutation(fn)`: they abort on a deps change and on unmount, guard against stale responses, and type the error as an `Error`.
  - `@rexezuge/web/styles.css`: the `--color-*` token defaults (overridable Tailwind theme defaults), the kit's three animations, and the package's own `@source` scan.
  - Adoption gaps closed: `configureClassMerge(twMerge)`, `Button` `loadingIcon`, `LanguageSelector` `icon` / `compact` / `className`, and a lazy `useNotice({ initial: () => … })`.
  - Deprecated: the `theme.ts` inline-style exports (`theme`, `buttonColors`, `cardStyle`, `inputStyle`, `tableCardStyle`, `thStyle`, `tdStyle`, `paginationBtnStyle`, `btnBase`, `btnBlueStyle`, `btnGreenStyle`, `btnSmallStyle`). They are **removed in 2.0**. Tailwind class helpers are the single styling API.

### Patch Changes

- Updated dependencies [0127e4b]
  - @rexezuge/contracts@1.12.0
  - @rexezuge/errors@1.12.0
  - @rexezuge/shared@1.12.0

## 1.11.0

### Patch Changes

- Updated dependencies [17b1a4f]
  - @rexezuge/shared@1.11.0
  - @rexezuge/errors@1.11.0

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
  - @rexezuge/errors@1.10.0
  - @rexezuge/shared@1.10.0

## 1.9.4

### Patch Changes

- d1a61b3: `createApiClient` forwards a caller's `cache` mode to `fetch`, and the UI peers
  (`react`, `react-dom`, `lucide-react`) are optional so importing the
  framework-free API client does not require a UI toolchain.
- @rexezuge/errors@1.9.4
  - @rexezuge/shared@1.9.4

## 1.9.3

### Patch Changes

- Updated dependencies [b677b6b]
  - @rexezuge/shared@1.9.3
  - @rexezuge/errors@1.9.3

## 1.9.2

### Patch Changes

- @rexezuge/errors@1.9.2
  - @rexezuge/shared@1.9.2

## 1.9.1

### Patch Changes

- @rexezuge/errors@1.9.1
  - @rexezuge/shared@1.9.1

## 1.9.0

### Patch Changes

- @rexezuge/errors@1.9.0
  - @rexezuge/shared@1.9.0

## 1.8.2

### Patch Changes

- Updated dependencies [35c82a1]
  - @rexezuge/errors@1.8.2
  - @rexezuge/shared@1.8.2

## 1.8.1

### Patch Changes

- Updated dependencies [be338b5]
  - @rexezuge/errors@1.8.1
  - @rexezuge/shared@1.8.1

## 1.8.0

### Patch Changes

- @rexezuge/errors@1.8.0
  - @rexezuge/shared@1.8.0

## 1.7.2

### Patch Changes

- @rexezuge/errors@1.7.2
  - @rexezuge/shared@1.7.2

## 1.7.1

### Patch Changes

- @rexezuge/errors@1.7.1
  - @rexezuge/shared@1.7.1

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
  - @rexezuge/errors@1.7.0
  - @rexezuge/shared@1.7.0

## 1.6.1

### Patch Changes

- Updated dependencies [e31fb9b]
  - @rexezuge/errors@1.6.1
  - @rexezuge/shared@1.6.1

## 1.6.0

### Minor Changes

- 232f3f7: Add `reset()` To `useCopyToClipboard`

  `useCopyToClipboard` owned its feedback timer and could only clear `copied` by
  waiting it out. A consumer that hides the affordance itself — a clone menu that
  closes on an outside click, a tab no longer showing the field — is left holding
  a stale `true` for a confirmation that is no longer on screen, and the only way
  out is to wait.

  `reset()` clears the feedback early and cancels the pending timer, so the later
  unmount has nothing left to clear.

### Patch Changes

- @rexezuge/errors@1.6.0
  - @rexezuge/shared@1.6.0

## 1.5.2

### Patch Changes

- Updated dependencies [0812aa7]
  - @rexezuge/errors@1.5.2
  - @rexezuge/shared@1.5.2

## 1.5.1

### Patch Changes

- @rexezuge/errors@1.5.1
  - @rexezuge/shared@1.5.1

## 1.5.0

### Patch Changes

- Updated dependencies [f1d7a4a]
  - @rexezuge/errors@1.5.0
  - @rexezuge/shared@1.5.0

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
  - @rexezuge/errors@1.4.0
  - @rexezuge/shared@1.4.0

## 1.3.0

### Patch Changes

- @rexezuge/errors@1.3.0
  - @rexezuge/shared@1.3.0

## 1.2.0

### Minor Changes

- 10f0501: Converge the second round of the family's duplicated web primitives, and give
  `@rexezuge/web` a migration path — it had reached zero consumers.

  **New — `useCopyToClipboard`.** Durable-DAV's hook, the one copy that had solved
  the two failures the other three inlined handlers carried: a
  `navigator.clipboard.writeText` that throws _synchronously_ in an insecure
  context, and a rejected write that still showed the checkmark. Every value the
  family copies is a credential or an identifier, so a false success sends the
  operator away believing they have something they do not.

  **New — nine components**, each from the copy that had solved the divergence:

  - `AppPage`, `PageHeaderCard`, `ContextBar` — page layout. `ContextBar` takes its
    home link as a node rather than importing `react-router-dom`, which was the
    whole of its router coupling and the reason it could not be lifted before.
  - `Unauthorized` — five byte-identical copies. Its button branch now takes an
    `onAuthenticate`, because all seven copies hard-coded a `location.assign` that
    jsdom refuses to run, leaving the one branch that matters untested.
  - `NoticeBar` — renders this package's own `Notice`, so it composes with
    `useNotice` instead of each repo shuffling `{type, text}` into `{kind, message}`
    at the call site. Errors assert, successes stay polite.
  - `LanguageSelector` — now reads `LocaleUtil`'s shared 12-locale table instead of
    the copy every one of the eight repos re-declared. Mail-Otter's `'unknown'`
    sentinel is `null` here, so it can no longer be confused with a locale spelled
    `unknown`.
  - `RefreshButton`, `ReadOnlyField`, `TypeToConfirmModal` — the clipboard-bearing
    controls.

  **`lucide-react` is now a peer (`^1.49.0`).** Three of the nine need glyphs, and
  reimplementing icon path data in this package would fork lucide's artwork and
  freeze it. Labels stay props — no component here calls `useTranslation`, because
  the app rendering a dialog knows what it says. `Button` keeps using this
  package's own `Spinner`; chrome is cheap to draw, iconography is not.

  **Two defects fixed in the copies themselves.** `ReadOnlyField` rendered its
  `Label` with no `htmlFor`, so the value input had _no accessible name_ — announced
  as a bare "edit text" for a field holding a secret. And every copy of
  `Unauthorized` hard-coded its navigation, which is why that branch had no
  assertions.

  **`codemods/` can now migrate these.** A new transform, not a `SUBPATH_RULES`
  row: consumers never import their own web app by package name, so every
  component import in the family is relative (`../components/layout/AppPage`).
  `rewriteComponentImports` matches those by basename, rewrites the twelve
  converged components onto `@rexezuge/web`, merges the duplicate clauses it
  creates, and **names** the components the kit has not converged rather than
  skipping them.

  `Button`, `Card`, `Badge` and `Input` are deliberately **not** in that table.
  They are already in this package, but the kit's versions are not the repos' —
  the kit's `Button` replaced `class-variance-authority` with a plain `Record`.
  They were not verified the way the twelve above were, and adding them would let
  `adopt.ts` silently restyle six repos. That is a separate audit.

### Patch Changes

- @rexezuge/errors@1.2.0
  - @rexezuge/shared@1.2.0

## 1.1.0

### Minor Changes

- b5f52a8: Converge the family's HTTP layer and web primitives into the kit, and fix the
  defects found while auditing the existing packages against the rest of the
  family.

  **New — `@rexezuge/http`.** The rate limiter, security headers, Cloudflare
  Access auth, error mapper and route bases were four copies each across
  Durable-DAV, Durable-DAV-Router, Edge-Git and Edge-Sonic. Edge-Sonic's variants
  were the ones that had solved the defects the others still carried, so those are
  the base: the per-request bucket sweep, the resolver-valued `max`, the
  `Retry-After` header, the `env.ACCESS` binding that replaced an
  `executionCtx.access` branch that could never execute, and the
  `securityHeaders` `no-store` predicate — now a **required** argument, because a
  predicate copied from another router's route table is an unconditional no-op
  rather than a conservative default.

  **D1 and identity read `null` for an absent row**, matching `D1Result.first()`,
  `KVNamespace.get()`, and every service above them. `CursorCodec.decodeOrThrow` no
  longer answers "absent" as well as "malformed": absence is the caller's decision
  and `decode` is the lenient path.

  **New — `AbstractScheduledTask` / `TaskRegistry`** in `@rexezuge/runtime`, from
  the seven copies that ranged from 13 to 103 lines. Run bookkeeping, failure
  recording, and a recorder port so `runtime` keeps no D1 dependency.

  **New — OAuth2 PKCE helpers** in `@rexezuge/shared`, from the byte-identical
  pair in Mail-Meow and Mail-Otter.

  **New — `ModalShell`, `ConfirmDeleteModal`, `LoadingSpinner`, `EmptyState`** in
  `@rexezuge/web`. Deliberately dependency-free: labels arrive as props rather
  than from `useTranslation`, so adopting these does not require a translation
  library or an icon set.

  **`adopt.ts` implements `--remove-packages`.** The flag was documented as step 3
  of the migration and read `void removePackages;`. It now reports workspace
  packages whose imports reached zero — with reference counts for the ones that did
  not, so the list is never mistaken for the whole picture — and deletes only on
  `--write --remove-packages`. `flagValue` no longer returns the positional root as
  the scope when `--scope` is absent, which made a missing flag a silent no-op run.

  The orchestrator gains its own suite (`adopt.test.ts`, 11 cases) covering the
  `--write`-across-a-repo path that previously had none, including idempotency.

### Patch Changes

- Updated dependencies [b5f52a8]
- Updated dependencies [b5f52a8]
  - @rexezuge/errors@1.1.0
  - @rexezuge/shared@1.1.0

## 1.0.9

### Patch Changes

- Updated dependencies [7c76159]
  - @rexezuge/errors@1.0.9
  - @rexezuge/shared@1.0.9

## 1.0.8

### Patch Changes

- @rexezuge/errors@1.0.8
  - @rexezuge/shared@1.0.8

## 1.0.7

### Patch Changes

- ec1f306: Adopt the family's Prettier configuration (`.prettierrc`, `.prettierignore`, `.editorconfig`) and reformat the repository to match. `pnpm run format` rewrites in place; `pnpm run format:check` is the CI gate and the only one of the two that fails rather than repairing. The published `dist/` output is byte-identical — this is formatting and tooling only.
- Updated dependencies [ec1f306]
  - @rexezuge/errors@1.0.7
  - @rexezuge/shared@1.0.7

## 1.0.6

### Patch Changes

- @rexezuge/errors@1.0.6
  - @rexezuge/shared@1.0.6

## 1.0.5

### Patch Changes

- @rexezuge/errors@1.0.5
  - @rexezuge/shared@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [3a09e1f]
  - @rexezuge/shared@1.0.4
  - @rexezuge/errors@1.0.4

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
  - @rexezuge/errors@1.0.3
  - @rexezuge/shared@1.0.3

## 1.0.2

### Patch Changes

- aa4210b: Add README and package description for every published package. Only `@rexezuge/tooling` had either, so the other seven npm pages rendered blank.
- Updated dependencies [aa4210b]
  - @rexezuge/errors@1.0.2
  - @rexezuge/shared@1.0.2

## 1.0.1

### Patch Changes

- @rexezuge/errors@1.0.1
  - @rexezuge/shared@1.0.1
