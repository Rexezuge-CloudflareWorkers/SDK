# @rexezuge/tooling

Config factories, repo scripts, test helpers, and CI templates for the
Rexezuge-CloudflareWorkers family.

**Almost no internal dependencies.** The config factories, the Pages proxy and the test
helpers import nothing from another `@rexezuge/*` package. The two exceptions are
`@rexezuge/testing` (the deprecated `cloudflare:workers` re-export and the mock
the Vitest factories fall back to) and `scripts/backup/encrypt-backup.ts`, which uses `@rexezuge/d1`'s AES-GCM so a backup
and the workers share one definition of "what an encryption key looks like"; that
dependency is declared on this package and is only ever resolved in a consumer
repo, where the kit is installed alongside `@rexezuge/d1`.

Everything here is a convergence of the same file copied across ten monorepos. Each
export carries a header comment naming the repos it came from and the decision the
convergence made — those headers are the documentation.

---

## 1. Config factories

Four factories, four lines of consumer wiring each. The lint factory needs its
plugin set as peers — install them alongside the kit:

```bash
pnpm add -D @rexezuge/tooling eslint typescript typescript-eslint vitest \
  globals eslint-config-prettier eslint-plugin-prettier \
  eslint-plugin-regexp eslint-plugin-sonarjs eslint-plugin-unicorn \
  prettier jsonc-parser
```

### ESLint

```js
// eslint.config.mjs — the whole file
import { defineRepoLintConfig } from '@rexezuge/tooling/eslint';

export default defineRepoLintConfig({ scope: '@my-app' });
```

Converged from Durable-DAV's 436-line `eslint.config.mjs` (the layered
`no-restricted-imports` boundary rules), Edge-Sonic's 730-line config (which lints
`test/**`, turns `unicorn/prefer-ternary` off with its reasons, and covers the
`import()` hole in `no-restricted-imports` with a matching `no-restricted-syntax`
rule), Mail-Meow's hard-error formatting gate, and AWS's `allowTypeImports` DAO
boundary.

The layer table is parameterized by `scope`, so `@my-app/api` is banned from
`apps/api` exactly as `@durable-dav/api` was. Canonical decisions:

- `prettier/prettier` is an **error**, not a warning. `pnpm run lint` is
  `eslint --fix --quiet` in most repos, and `--quiet` discards warnings — so a
  `prettier/prettier` warning is a silent no-op. Edge-Sonic had 242 files in that
  state: the gate had never run.
- `test/**` is **linted**, not ignored, with a narrow override block for Vitest
  idioms. The source repos ignored it, and ~200 KB of test code had accumulated
  violations nothing reported.
- `apps/web` gets `globals.node` **plus** `globals.browser`, and is banned from
  every `@scope/*` package — the SPA's own copy of a shared helper is the
  convention, and a lint gate that does not say so is a convention.

A consumer that needs `eslint-plugin-react-hooks` appends it, because the kit stays
zero-dependency and the plugin belongs to the app:

```js
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  ...defineRepoLintConfig({ scope: '@my-app' }),
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs['recommended-latest'].rules,
  },
];
```

### The family manifest — `.rexezuge.jsonc`

One file at the repo root says what the repo _is_. The factories read it instead
of encoding consumer directory names, so the kit carries no repo layout and a
repo's layout stays out of its lint config.

```jsonc
// .rexezuge.jsonc
{
  "$schema": "./node_modules/@rexezuge/tooling/schema/manifest.schema.json",
  "name": "mail-meow",
  "scope": "@mail-meow",
  "features": {
    "d1": { "binding": "DB", "database": "mail-meow", "migrationsDir": "migrations" },
    "web": { "pages": true, "spaShell": true },
    "background": true,
    "backupD1": true,
    "durableObjects": ["CronTasksDO"],
    "workflows": ["SyncWorkflow"],
    "email": true,
  },
  "layers": [
    { "name": "shared", "dir": "packages/shared", "mayImport": [] },
    { "name": "data", "dir": "packages/backend-data", "mayImport": ["shared"] },
    { "name": "services", "dir": "packages/backend-services", "mayImport": ["shared", "data"] },
    { "name": "api", "dir": "apps/api", "mayImport": ["services", "shared"], "typeOnly": ["data"], "http": true },
    { "name": "web", "dir": "apps/web", "mayImport": [], "browser": true },
  ],
  "quality": {
    "coverage": { "lines": 80, "branches": 70, "functions": 80, "statements": 80 },
    "godFiles": { "soft": 300, "hard": 400 },
  },
  "extensions": { "mail-meow": { "anything": "the kit never reads this" } },
}
```

| Field                 | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`, `scope`       | Required. `scope` is the npm scope with its `@`; `defineRepoLintConfig` takes it from here when `scope` is not passed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `features`            | `d1 {binding, database, migrationsDir?, legacyName?, reason?}`, `kv {bindings[], namespaceNames?, legacyBindings?}`, `web {pages, spaShell, buildScript?, pagesProject?}`, `secrets {<secret_name>: {source: 'external', env}}`, `background`, `backupD1`, `durableObjects[]`, `queues[]`, `workflows[]`, `email`, `android`. Declarative today; scripts and templates key off it.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `layers[]`            | `name`, `dir` (no globs), `mayImport[]` (layer names; `[]` isolates the layer from the whole scope), optional `typeOnly[]`, `package`, `forbid[]` + `forbidMessage`, `http`, `browser`. Replaces the canonical layer table.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `quality.coverage`    | `{lines, branches, functions, statements}`. The default `thresholds` of `defineUnitVitestConfig` / `defineRepoVitestConfig` (an explicit `thresholds` option wins).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `quality.godFiles`    | `{soft, hard}`, read by `check-god-files`. **May only be lowered**: the validator refuses a value above the family 300 / 400.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `features.workers`    | `[{template, config?}]`: the workers `prepare-wrangler` / `init-secrets` handle. Absent: `apps/api/wrangler.template.jsonc` to `wrangler.jsonc`. Paths are relative to the repo root (not to the template's directory); `config` is unique.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `workflows.repoOwned` | `[{file, reason}]`: workflow files the repo owns (Pigeongram's `android-build.yml`). Exempts them from `rexezuge doctor`'s `workflows.callers` check and from nothing else; `reason` is required and non-empty, and doctor reports each as an info line. `file` is a bare name under `.github/workflows/`. The CI/CD callers and every file `sync` generates or replaces (`continuous-integration.yml`, `continuous-deployment.yml`, `scheduled-version-update.yml`, `backup-d1.yml`, `backup-main.yml`, `upstream-sync.yml`, and the legacy names `ci`, `cd`, `deploy`, `worker-ci`, `worker-cd`, `version-update`) can never be declared: the manifest is invalid. A declared file that does not exist fails doctor. Exports `GENERATED_WORKFLOW_FILES` and `isGeneratedWorkflowFile`. |
| `extensions`          | The open side. One object per owner namespace, free-form, never read by the kit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

`features.secrets` declares a Secrets Store secret that `init-secrets` cannot generate because the operator holds the value (a Telegram bot token): `"secrets": { "telegram-bot-token": { "source": "external", "env": "TG_BOT_TOKEN" } }`. When the store lacks the secret it is created from that environment variable (in CD, from the `EXTERNAL_SECRETS_JSON` repository secret, a JSON object from variable name to value that `worker-cd.yml` exposes to the `init-secrets` step only); an unset or empty variable fails the step naming the **variable**. The value goes to `wrangler` on stdin, is never printed or put in an error, and is stripped from the `wrangler` child environment. An existing secret is never replaced, so only the first deploy needs it. The `env` name must be UPPER_SNAKE and not `CLOUDFLARE_*`, `GITHUB_*`, `NODE_*`, `PATH` or similar. A secret with neither a generator shape nor a declaration still fails with `Unknown secret`.

`features.workers` makes the template path manifest-driven: each `{ template, config? }` entry is copied to its `config` (default `wrangler.jsonc`) and
provisioned in turn, and `init-secrets` visits the same configs. List each `config` in `worker-cd.yml`'s `worker-configs` input so it is deployed too.
`WRANGLER_JSONC` holds one config, so it is refused when several workers are declared. `features.kv` drives `prepare-wrangler`'s KV provisioning: it adds the listed bindings a hand-written config lacks and creates their namespaces
(`<worker>-<binding lower-cased>`, or the name `namespaceNames` gives for a namespace that predates that convention). **No `features.kv`, no KV binding and no
namespace**: a repo without a cache no longer gets a phantom `CACHE`. A placeholder KV id the config itself carries is still resolved. `features.web.buildScript`
names a **root** `package.json` script that builds the SPA (a wrapper such as `verify:tailwind && build`); CI and CD run `pnpm run <script>` instead of
`pnpm --filter <scope>/web run build`. `features.web.pagesProject` names the Pages project (else the `CLOUDFLARE_PAGES_PROJECT_NAME` variable, else `<name>-web`).

**Binding names are UPPER_SNAKE.** A repo whose deployed Worker predates the rule cannot rename a binding without a
deploy-affecting change, so the manifest has a written exception: `features.d1: { binding: 'AccessBridgeDB', database, legacyName: true, reason: '…' }`
and `features.kv: { bindings: ['AccessBridgeKV'], legacyBindings: { AccessBridgeKV: '…' } }`. The `reason` is required (a
`legacyName` without one, or a `reason` without `legacyName`, is an error), the name must still be a plain identifier, and an
exception for a name that is already UPPER_SNAKE is refused. `rexezuge doctor` reports every exception as the WARN
`manifest.legacy-bindings`; a repo that accepts it silences that check with a written reason in `extensions.doctor.disable`.

The schema is closed: an unknown key is an error with its path (`features.d1.binding: "db" is invalid (an UPPER_SNAKE binding name)`), because a
typo that is silently ignored is a gate that never ran. Every problem is reported at once.

```ts
import { loadManifest, parseManifest, validateManifest } from '@rexezuge/tooling/manifest';

loadManifest(process.cwd()); // FamilyManifest | null (null: no file); throws ManifestError when present but invalid
```

**What reads it.** `defineRepoLintConfig` loads `<tsconfigRootDir or cwd>/.rexezuge.jsonc` automatically (`manifest: false` ignores it,
`manifest: {...}` passes one in). `layers` replace the canonical table: each layer bans every other layer's `<scope>/<basename of dir>` it does not
list, `typeOnly` layers become an `allowTypeImports` ban, and `http` / `browser` name the directories the strict rules and the browser globals apply to.
A manifest **without** `layers`, or no manifest at all, keeps the legacy canonical table (`projectDirs`, now `@deprecated`), so nothing breaks on upgrade.
The Vitest factories read `quality.coverage`; `check-god-files` reads `quality.godFiles`.

**Per-consumer entries.** The legacy table hard-coded these directories, so a repo adopting `layers` restates the ones it relied on:

| Repo(s)                                                                                                | Layers to declare                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mail-Meow, Mail-Otter, Mail-Bee, AWS-AccessBridge, Agent-Router, Image-Host, Pigeongram, CalDAV-Bridge | `shared`, `backend-runtime`, `backend-data`, `provider-clients`, `backend-services`, `apps/api` (`typeOnly: ["data"]`, `http: true`), `apps/background`, `apps/web` (`browser: true`, `mayImport: []`); `backend-errors` where present |
| Durable-DAV, Durable-DAV-Router, Edge-Sonic                                                            | the above plus `webdav` and (Durable-DAV) `dav-store`; `apps/api` bans `dav-store`                                                                                                                                                     |
| Edge-Git                                                                                               | the above plus `git-protocol` and `git-service`; `apps/api` bans `git-service`                                                                                                                                                         |
| Discord-Telegram-Bridge, Records-Provider                                                              | their `bridge-core` / `record-core` boundary as `extraLayers` today; move it to `layers` when they adopt a manifest                                                                                                                    |
| TOTP-Generator, ChordDHT-Tracker                                                                       | `apps/api` (`http: true`) and `apps/web` (`browser: true`); ChordDHT-Tracker also imports `hono` from a package, so mark that package `http: true`                                                                                     |

### Strict lint rules

`defineRepoLintConfig` carries a **strict side** that is on by default and has no wholesale off switch. The only way to waive a rule is a per-file
`// eslint-disable-next-line <rule> -- <reason>` (or a later config block in your own `eslint.config.mjs`), so a waiver is visible in review. Every message
names the kit API to use. The rules use kit-local rules (`rexezuge/restricted-import`, `rexezuge/no-hand-built-envelope`) and `no-restricted-globals`,
not `no-restricted-imports` / `no-restricted-syntax`, because flat config _replaces_ a rule's options per file: a strict entry in those two would erase
(or be erased by) the layer boundaries wherever their globs overlap.

| Rule                                | Bans                                                                             | Use instead                                                                                        | Exempt                                       |
| ----------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `no-restricted-globals` (`console`) | `console.*`                                                                      | `createLogger` from `@rexezuge/runtime` (redacts, levels, correlates)                              | browser dirs (`apps/web`), `scripts/`, tests |
| `rexezuge/restricted-import`        | `hono`, `chanfana` (static, re-export, dynamic `import()`, `require`; types too) | `createApiApp` from `@rexezuge/http/hono`; keep framework types in the http layer                  | `apps/api`, `http: true` layers, `httpDirs`  |
| `rexezuge/restricted-import`        | `jose`                                                                           | `accessAuth` / `authenticateAccess` from `@rexezuge/http` (`forgeAccessJwt` in tests)              | `http: true` layers, `httpDirs`, tests       |
| `rexezuge/restricted-import`        | `uuid`, `nanoid`                                                                 | `UUIDUtil` / `CryptoIdGenerator` from `@rexezuge/shared` (inject an `IdGenerator`)                 | `http: true` layers, `httpDirs`, tests       |
| `rexezuge/no-hand-built-envelope`   | an object literal `{ Exception: { Type, … } }`                                   | throw a typed error from `@rexezuge/errors`; the `@rexezuge/http` error mapper builds the envelope | `http: true` layers, `httpDirs`, tests       |
| `rexezuge/todo-format`              | a `TODO` / `FIXME` comment line without a scope or a description                 | `TODO(<scope>): <text>`, e.g. `// TODO(sdk): replace with the kit helper`                          | none                                         |

**Task markers.** `rexezuge/todo-format` replaces `sonarjs/todo-tag` and `sonarjs/fixme-tag` (both switched off in the repo config), which flagged even a scoped
marker and made every tracked gap an error. A marker is a comment line that starts with `TODO` or `FIXME`: `TODO(<scope>): <text>` passes (the scope names who or what
it waits on, and the text what is to be done); a bare `TODO`, `TODO:`, `FIXME fix it` or `TODO(sdk)` with no text is an error. Prose that merely mentions the word
("the TODO list") is not a marker. A repo can no longer need `eslint-disable sonarjs/todo-tag` to track an SDK gap.

`description`-required disable comments (`eslint-comments/require-description`) are not enforced: no comments plugin is part of the kit's peer set.
Pass `httpDirs: ['packages/http']` for an http package in a repo without a manifest.

### Presets — tsconfig and Prettier

The family carried thirteen identical root `tsconfig.json` copies, near-identical per-app ones, and identical `.prettierrc`s. They are presets now:

```jsonc
// tsconfig.json (root: tests and tooling)
{ "extends": "@rexezuge/tooling/tsconfig/base.json" }

// apps/api/tsconfig.json (likewise apps/background)
{
  "extends": "@rexezuge/tooling/tsconfig/worker.json",
  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },
  "include": ["../../worker-configuration.d.ts", "src/**/*.ts"],
}

// apps/web/tsconfig.json
{ "extends": "@rexezuge/tooling/tsconfig/web.json", "include": ["src/**/*.ts", "src/**/*.tsx"] }
```

- `base.json`: ES2022, `module: ES2022`, `moduleResolution: Bundler`, `strict`, `isolatedModules`, `noEmit`, `resolveJsonModule`, `skipLibCheck`.
- `worker.json`: base, `lib: [ES2022, DOM]`. The Workers types come from the repo's generated `worker-configuration.d.ts`, which the repo adds to `include` (the preset cannot know its path).
- `web.json`: base with `lib: [ES2022, DOM, DOM.Iterable]` (never behind the base: the SPA type-checks the shared `contracts` package) and `jsx: react-jsx`.
- `sync --write` sets `extends` (as the first key), and drops `compilerOptions` entries exactly equal to what the preset sets; a differing value is never touched.
- Prettier: `"prettier": "@rexezuge/tooling/prettier"` in `package.json` (140 columns, single quotes, semicolons, spaces), then delete `.prettierrc`.
  A package that needs a tweak imports the config and spreads it from a `prettier.config.mjs`.

The SDK's own `tsconfig.base.json` extends `base.json` and `package.json` uses the Prettier preset.

### Vitest — the worker and packages half

```ts
// vitest.config.mts
import { defineUnitVitestConfig } from '@rexezuge/tooling/vitest';

export default defineUnitVitestConfig({
  scope: '@my-app',
  thresholds: { statements: 60, branches: 55, functions: 65, lines: 60 },
});
```

v8 coverage with the converged include/exclude patterns (scripts, tests, barrels,
generated files, type-only modules), the `@scope/* → src` workspace table (when the
manifest declares `layers`, one alias per layer: `<scope>/<package or basename of dir>` to `<dir>/src` (except a `web` layer whose `src` has no `index.*` file: an SPA is not an importable package, and the alias would shadow a built workspace package of that name); otherwise the family superset `DEFAULT_WORKSPACE_PACKAGES`,
which includes `contracts` and is exported from `@rexezuge/tooling/vitest`; an explicit `packages` always wins),
`cloudflare:workers` / `cloudflare:sockets` / `cloudflare:workflows` aliased to
the bundled Node stand-ins, `@rexezuge/*` kept inside Vite's pipeline
(`noExternal` — the kit ships bundler-style extensionless imports that Node's
resolver refuses), and `test/integration/**` plus every SPA shape excluded so
this config and the next one partition the suite rather than each running all
of it. Vitest 4 removed `coverage.all`; an explicit `include` now reports files
no test imported, which is the behaviour it was there to get.

**Thresholds are a consumer argument, not a kit default.** A floor is a per-repo
ratchet measured against that repo's suite; the kit cannot know a number, and
guessing one is how floors get lowered.

### Vitest — the SPA half

```ts
// vitest.web.config.mts
import { defineWebVitestConfig } from '@rexezuge/tooling/vitest-web';

export default defineWebVitestConfig({
  scope: '@my-app',
  plugins: [react()],
  thresholds: { statements: 55, branches: 52, functions: 54, lines: 56 },
});
```

Converged from Durable-DAV-Router's and Mail-Otter's `vitest.web.config.mts`:
jsdom for every file, `pool: 'threads'` bounded rather than a fork per file (a
jsdom document per fork is what exhausts memory and dies with a bare "Worker
exited unexpectedly"), and every suite shape the family uses collected
(`test/web/**`, `test/**/web-*`, `apps/web/**`). `@/` and `~/` both mean the
SPA here (Mail-Otter's source imports through `@/`, Mail-Meow's and
CalDAV-Bridge's tests through `~/`); pass `environment: 'happy-dom'` for
CalDAV-Bridge's lighter DOM.

### Vitest — the single-file `projects` composition

```ts
// vitest.config.mts
import { defineRepoVitestConfig } from '@rexezuge/tooling/vitest-repo';

export default defineRepoVitestConfig({
  scope: '@my-app',
  web: { environment: 'happy-dom', plugins: [react()] },
  thresholds: { statements: 87, branches: 77, functions: 88, lines: 90 },
});
```

The same two halves as `projects` entries in one file (AWS-AccessBridge,
Mail-Meow, CalDAV-Bridge) with one root coverage gate. Each project repeats
the alias table — projects do not inherit the root `resolve` — with `@/` → API
on backend and `@/` + `~/` → SPA on web. Two-file repos keep the two factories
above; this one delegates to the same core.

### Vitest — the integration suite

```ts
// test/integration/vitest.config.mts
import { defineIntegrationVitestConfig } from '@rexezuge/tooling/vitest-integration';

export default defineIntegrationVitestConfig({
  scope: '@my-app',
  define: { __INTEGRATION_MIGRATION_SQL__: JSON.stringify(migrationSql) },
  plugins: [cloudflareTest({ wrangler: { configPath: './test/integration/wrangler.test.jsonc' } })],
  pool: cloudflarePool({ wrangler: { configPath: './test/integration/wrangler.test.jsonc' } }),
  ssrNoExternal: ['hono', 'chanfana', '@my-app'],
});
```

The workspace table without `cloudflare:*` mocks (the real runtime provides
them), defaulting to `test/integration/**/*.int.test.ts`. The workerd plugin,
pool and migration defines pass through untouched — importing them here would
make the tooling package undownloadable without workerd. CalDAV-Bridge's
`node:sqlite` suite passes `include: ['test/integration/**/*.test.ts']` and no
harness wiring.

### Vite — the SPA build

```ts
// apps/web/vite.config.ts
import react from '@vitejs/plugin-react';
import { defineWebViteConfig, spaShellEmbedPlugin } from '@rexezuge/tooling/vite';

export default defineWebViteConfig({
  plugins: [react(), tailwindcss()],
  proxy: {
    '/user': { target: 'http://localhost:8787', changeOrigin: true },
    '/rest': { target: 'http://localhost:8787', changeOrigin: true },
  },
  // The ONE repo-specific piece, passed in rather than hardcoded: the worker and
  // the generated-module path differ per repo.
  spaShell: { path: 'apps/api/src/generated/spa-shell.ts' },
});
```

A proxy entry also takes `headers` (static request headers) and `origin: true`, the first-class fix for local
`/user` mutations being rejected by the worker's origin guard: the dev proxy rewrites `Origin` to the target's origin
and `Referer` to the same origin (path kept), so the guard sees the worker's own origin. Development only (a build has
no proxy), and refused for a non-loopback target (`localhost`, `127.0.0.1`, `[::1]`), so it cannot forge the Origin of a
deployed worker; combining it with an `Origin`/`Referer` entry in `headers` is refused too.

```ts
proxy: { '/user': { target: 'http://localhost:8787', changeOrigin: true, origin: true } },
```

`spaShellEmbedPlugin(target)` is the converged body of all eight copies of the
`spa-shell-embed` plugin, including Edge-Sonic's fix of skipping a build that
emitted no `dist/index.html` rather than throwing. Paths resolve from the directory
the build runs in — **not** from this module, which would point inside
`node_modules`.

---

## 2. Pages proxy

```ts
// functions/[[path]].ts
import { createPagesProxy } from '@rexezuge/tooling/functions/pages-proxy';

export const onRequest = createPagesProxy();
```

The converged `functions/[[path]].ts` shim, verified against Durable-DAV,
Mail-Meow and Edge-Git. It strips hop-by-hop and client-forwarding headers, sets
`X-Forwarded-Host/Proto/Uri` from values it reads off the request rather than the
client, replaces `X-Forwarded-For` from `CF-Connecting-IP` (never conditionally —
that is the defect Mail-Meow recorded fixing), forwards the body as a stream with
`duplex: 'half'` for anything but GET/HEAD, and hands the request to
`env.API_WORKER`.

Structural `Fetcher` / `PagesFunction` types: no `@cloudflare/workers-types`
import, so the module typechecks without a generated `worker-configuration.d.ts`.

`createPagesProxy({ forwardClientIp: false })` is the Edge-Sonic variant, for a
worker that refuses `X-Forwarded-For` outright.

With the default options the whole file is a re-export (this is what `rexezuge sync` writes):

```ts
// functions/[[path]].ts
export { onRequest } from '@rexezuge/tooling/pages-proxy';
```

---

## 3. Test helpers

### `test/mocks/cloudflare-workers` — the `cloudflare:workers` stand-in

**Moved to [`@rexezuge/testing`](../testing/README.md).** `@rexezuge/tooling/test/mocks/cloudflare-workers` stays as a `@deprecated` re-export, so existing shims
keep resolving. `defineUnitVitestConfig` / `defineRepoVitestConfig` alias `cloudflare:workers` to `<repo>/test/mocks/cloudflare-workers.ts` when it exists and
to `@rexezuge/testing/cloudflare-workers` when it does not, so a repo deletes its copy and changes nothing else. `@rexezuge/testing` is therefore the second
declared dependency of this package (beside `@rexezuge/d1`).

### `test/integration-migrations` — applying the migration directory

```ts
import { createMigrationHelper } from '@rexezuge/tooling/test/integration-migrations';

const migrations = createMigrationHelper({ migrationsDir: new URL('../../migrations', import.meta.url).pathname });

beforeAll(async () => {
  await migrations.applyMigrations(env.DB); // every file, in wrangler's order
});

it('upgrades a pre-0004 database', async () => {
  await migrations.applyMigrations(env.DB, { to: '0003_href_prefix_mode.sql' }); // seed the old shape
  await migrations.applyMigrations(env.DB, { from: '0004_user_identity.sql' }); // then the one under test
});
```

A factory, because every source repo hardcodes where its migrations live. Generic
over a structural `D1DatabaseLike` — `prepare`, and `batch` when the binding has it
— so a fake D1, a real D1 under workerd, and Miniflare's D1 all satisfy it. The
splitter is trigger-aware, and each file is one `batch()` whose failure names the
file and the statement.

---

## 4. Scripts

Run them through the [`rexezuge` CLI](../cli/README.md), which imports them as functions and runs compiled JavaScript on Node 24 (no `tsx`):

```bash
pnpm add -D @rexezuge/cli
pnpm exec rexezuge god-files            # check-god-files
pnpm exec rexezuge spa-shell ensure     # ensure-spa-shell-stub
pnpm exec rexezuge spa-shell verify     # verify-spa-shell
pnpm exec rexezuge locales validate     # validate-locales
pnpm exec rexezuge migrations verify    # verify-migrations
pnpm exec rexezuge migrations lock      # migrations-lock
pnpm exec rexezuge prepare-wrangler     # prepare-wrangler-config
pnpm exec rexezuge init-secrets         # init-secrets
```

**Deprecated, still working:** running a script's `.ts` file directly (`pnpm exec tsx node_modules/@rexezuge/tooling/src/scripts/<name>.ts [args]`) or copying
the `scripts/` tree into a repo. Both keep their command-line behaviour and exit codes, but a vendored copy is exactly what `rexezuge doctor` flags
(`vendored.*`); switch the `package.json` script and the workflow step to the CLI and delete the copy.

Every entrypoint also exports its work as a function, so the CLI (and your own tooling) can call it without a subprocess: `main(args)` in
`ensure-spa-shell-stub`, `verify-spa-shell`, `migrations-lock`, `prepare-wrangler-config` (reads `process.env` and `process.cwd()` when first imported) and `init-secrets` (async),
plus the pure rule functions (`checkGodFiles`, `verifyMigrations`, `verifySpaShell`, `collectLocaleProblems`). Each module runs its CLI only when it is the entrypoint.

| Script                       | What it does                                                                                   | Usage                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `check-god-files.ts`         | 300-line warn / 400-line critical guard, warn-only by default, with an allowlist               | `--root <dir>` `--allowlist <file>` `--soft 300` `--hard 400` `--fail-on-hard` `--ratchet` / `--update` |
| `ensure-spa-shell-stub.ts`   | writes the empty `spa-shell.ts` stub when absent; never overwrites                             | `[repo-root]`                                                                                           |
| `verify-spa-shell.ts`        | rejects a missing, stubbed, or half-refreshed SPA shell                                        | `[repo-root]`                                                                                           |
| `validate-locales.ts`        | two-way key parity, empty values, `{{placeholder}}` parity, base-locale bundle                 | `[locales-dir]`                                                                                         |
| `verify-migrations.ts`       | migration names, numbering, digests against the lock; read-only                                | `[migrations-dir]`                                                                                      |
| `migrations-lock.ts`         | `--write` for the above: add-only lock update                                                  | `[migrations-dir]`                                                                                      |
| `prepare-wrangler-config.ts` | materializes `wrangler.jsonc` and provisions the resources it names                            | env-driven                                                                                              |
| `init-secrets.ts`            | creates the declared Secrets Store entries, generate-if-absent; a no-op when none are declared | env-driven                                                                                              |
| `backup/encrypt-backup.ts`   | compresses and AES-GCM-encrypts an exported dump                                               | `BACKUP_ENCRYPTION_KEY`                                                                                 |

The rules each script enforces live in a module beside it, so the gates are unit
tested here: `god-files` rules in `check-god-files.ts`, `spa-shell` rules in
`spa-shell.ts`, locale rules in `validate-locales.ts`, migration rules in
`verify-migrations.ts`.

### The three that are gates, not chores

**`check-god-files.ts`** keeps every source repo's thresholds but makes the verdict
warn-only until the repo opts in with `--fail-on-hard`. The reason is in the
module: a ceiling set above the largest file in the tree measures nothing, and
Durable-DAV's own notes record ten files just over 300 with a hard limit that had
never fired. `scripts/god-files.allowlist.json` (a JSON array of repo-relative
paths, or `dir/` prefixes) records the known offenders so the report names only
what is new.

The allowlist is a **ratchet**: an entry may also be `{ "file": "src/big.ts", "lines": 412 }`,
the most lines that file may have. A counted file that grows past its record **fails the
run** (also in warn-only mode); one that shrank is reported `SHRUNK`, and one now under the
soft limit `REMOVABLE`. A plain path has no record yet (`UNRATCHETED`, never failing), so a
repo migrates by running `--ratchet` once, which records the current size of every plain
entry. `--ratchet` (alias `--update`) rewrites the file so it only ever goes **down**: it
records a missing count, lowers a shrunk one, drops a file under the soft limit or gone, and
never raises a count or adds an entry (raising is a hand-edited, reviewed diff). Directory
prefixes pass through unratcheted. The rules are in `god-files-ratchet.ts`; `rexezuge doctor`
does not read the allowlist, so it needs no change.

**`verify-migrations.ts` / `migrations-lock.ts`** exist because D1 records which
migrations it applied but not what they contained, so editing an applied migration
is invisible to every other tool. The lock is forward-only, `--write` is add-only
(an `edited` finding survives a write), and a squashed baseline exempts exactly the
set a squash rewrites or absorbs.

**`verify-spa-shell.ts`** is the only thing standing between a fresh clone and a
deploy that serves a blank page: both `apps/web/dist/` and the generated
`spa-shell.ts` are gitignored, and `postinstall` writes a deliberately empty stub.
Known limit, stated in the module: a _stale but self-consistent_ pair passes.

### The backup helpers

`backup/{d1-target,destination-config,naming,encrypt-backup}.ts` are the
generic half of Edge-Sonic's backup suite — the rules, not the upload jobs.
`d1-target.ts` refuses to export a database that was auto-provisioned moments ago,
`destination-config.ts` fails closed on an unencrypted destination, `naming.ts`
pins the artifact format (the workflow's upload glob and this prefix are one fact in
two places) and owns the retention window — `requireRetentionDays` rejects a bad
`BACKUP_RETENTION_DAYS` rather than defaulting one — and
`encrypt-backup.ts` does the crypto in-process with the kit's own AES-GCM.

`destinations.ts` holds the pure half of the upload step (the `<name>/production` prefix, the `aws s3 ls` row parser, the rule that a prune only
ever deletes backup artifacts older than the cutoff, the WebDAV target). `rexezuge backup d1 upload s3|webdav` in `@rexezuge/cli` runs `aws` and
`rclone` with them, so the backup workflow carries no repo-local scripts.

**Left local, deliberately:** `compare-reference.ts` and `change-email.ts` (business logic and personal-data operations, respectively; neither is tooling).

---

## 5. GitHub templates

`src/github/` holds what a repo copies, and it is small on purpose: the pipelines are the SDK's **reusable workflows**
(`.github/workflows/*.yml` in the SDK repository, `on: workflow_call`, tagged `v1`; see [`docs/workflows.md`](../../docs/workflows.md)).

```
src/github/
  workflows/continuous-integration.yml     # caller of worker-ci.yml
  workflows/continuous-deployment.yml      # caller of worker-cd.yml (workflow_run after CI)
  workflows/scheduled-version-update.yml   # caller of version-update.yml
  workflows/backup-d1.yml                  # caller of backup-d1.yml (manifest features.backupD1)
  workflows/backup-main.yml                # caller of backup-main.yml (mirrors to Azure DevOps / GitLab)
  workflows/upstream-sync.yml              # caller of upstream-sync.yml (a fork's weekly pull)
  dependabot.yml                           # weekly; groups kit, toolchain, cloudflare; updates the pnpm catalog
```

Each caller is about a dozen lines: its triggers, the permissions the called jobs need, one `uses:` at `@v1` and the secrets the called workflow declares, mapped by name (`secrets: inherit` works only inside the SDK's organization and is not least privilege; see `docs/workflows.md`, "Cross-organization callers").
`rexezuge sync --write` writes them (replacing a repo's full copy of the same workflow) and a test keeps these files identical to what it writes.
The composite actions (`setup-env`, `retry-step`) are no longer copied: the reusable workflows call them from the SDK at `@v1`.

---

## 6. Verifying this package

```bash
pnpm --filter @rexezuge/tooling exec tsc -p tsconfig.json
pnpm --filter @rexezuge/tooling typecheck
pnpm --filter @rexezuge/tooling test
```
