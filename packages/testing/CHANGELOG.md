# @rexezuge/testing

## 1.17.1

### Patch Changes

- @rexezuge/http@1.17.1
  - @rexezuge/runtime@1.17.1
  - @rexezuge/shared@1.17.1

## 1.17.0

### Patch Changes

- Updated dependencies [53374a7]
  - @rexezuge/http@1.17.0
  - @rexezuge/runtime@1.17.0
  - @rexezuge/shared@1.17.0

## 1.16.0

### Patch Changes

- Updated dependencies [48d691b]
  - @rexezuge/http@1.16.0
  - @rexezuge/runtime@1.16.0
  - @rexezuge/shared@1.16.0

## 1.15.0

### Patch Changes

- Updated dependencies [5d7cbaf]
  - @rexezuge/http@1.15.0
  - @rexezuge/runtime@1.15.0
  - @rexezuge/shared@1.15.0

## 1.14.0

### Patch Changes

- @rexezuge/http@1.14.0
  - @rexezuge/runtime@1.14.0
  - @rexezuge/shared@1.14.0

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

- @rexezuge/http@1.13.0
  - @rexezuge/runtime@1.13.0
  - @rexezuge/shared@1.13.0
