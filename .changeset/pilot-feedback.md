---
'@rexezuge/cli': minor
'@rexezuge/tooling': minor
'@rexezuge/http': minor
'@rexezuge/create-worker': minor
'@rexezuge/web': minor
---

Fixes from the first consumer migration (the TOTP-Generator pilot).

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
