# @rexezuge/contracts

## 1.17.1

No changes in this release.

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

## 1.16.0

No changes in this release.

## 1.15.0

No changes in this release.

## 1.14.0

No changes in this release.

## 1.13.0

No changes in this release.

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
