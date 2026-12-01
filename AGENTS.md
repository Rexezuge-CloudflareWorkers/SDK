# AGENTS.md

pnpm workspace (`pnpm@11.2.2`, Node 24 per CI). Thirteen public packages in
`packages/` (`errors`, `runtime`, `shared`, `i18n`, `d1`, `identity`, `web`,
`http`, `contracts`, `tooling`, `testing`, `cli`, `create-worker`, all `@rexezuge/*`) plus private `codemods/`
(`@rexezuge/sdk-codemods`). Family conventions (commits, branches, god-files, `null`/`undefined`, UI copy) are in
[`docs/conventions.md`](docs/conventions.md).

## Commands

- `pnpm install` then `pnpm run checks`, which runs `build && typecheck && lint:check && test && format:check`,
  the middle three recursive via `pnpm -r --if-present` and the outer two at the root.
  CI (`continuous-integration.yml`) runs these five as five separate jobs — keep the order and the split.
  The CI test job runs `pnpm run test:coverage` (each package's `vitest run --coverage`), which also
  enforces the per-package coverage floors in each `vitest.config.mts`; raise a floor when coverage
  rises, never lower it to get green.
- `pnpm run format` rewrites formatting in place; `pnpm run format:check` is the
  CI gate, and the only one of the two that fails instead of repairing.
- `pnpm run lint` repairs lint findings in place; `pnpm run lint:check` is the CI
  gate. The root `eslint.config.mjs` is `defineRepoLintConfig({ scope: '@rexezuge' })`
  from `@rexezuge/tooling/eslint` (the AWS-AccessBridge-converged config) plus the
  kit's own dependency boundaries as `extraLayers`.
- Per package: `pnpm --filter @rexezuge/<name> <build|typecheck|test>`.
- Single file: `pnpm --filter @rexezuge/<name> exec vitest run src/<file>`.

## Structure quirks

- Each package: `src/` + `tsconfig.json` (emits to `dist/`, excludes
  `*.test.ts`) + `tsconfig.test.json` (`noEmit`, includes tests). `build` is
  `tsc -p tsconfig.json && node ../../scripts/minify-dist.mjs` — `dist/*.js` ships
  esbuild-minified (external sourcemaps kept), `dist/*.d.ts` untouched.
  `typecheck` covers source and tests.
- Cross-package imports (`@rexezuge/d1` → `errors`, `shared`;
  `identity` → `d1`, `errors`, `shared`; `http` and `web` → `contracts`,
  `errors`, `shared`) resolve
  to `dist/` via `workspace:*`. **Always `build` before `lint`/`typecheck`/`test`
  after touching a dependency package**, or dependents test stale output — and `lint`
  additionally imports its own config factory from `@rexezuge/tooling`'s built output.
- The root `tsconfig.json` (`noEmit`, test files only) exists for the lint gate:
  typescript-eslint's project service only discovers `tsconfig.json`-named projects,
  and the build configs must keep excluding tests so `dist/` stays pure. Nothing
  builds from it.
- `@rexezuge/tooling` must stay dependency-free except its declared `@rexezuge/d1`
  dep (used only by `scripts/backup/encrypt-backup.ts`) and `@rexezuge/testing`
  (the `cloudflare:workers` mock the Vitest factories alias); its ESLint/vitest/vite
  factories take consumer repos as arguments (or read `.rexezuge.jsonc`) and
  never encode consumer paths. `@rexezuge/testing` is a dev-only leaf: nothing
  but `tooling` imports it, and it never imports `tooling`.
- **No server framework outside `@rexezuge/http/hono`.** `hono` and `chanfana`
  are imported only under `packages/http/src/hono/` (the explicit `./hono`
  exports entry) and nowhere else — not in the other eight packages, and not in
  `http`'s own root barrel, which stays structural-types-only (the root
  `eslint.config.mjs` enforces both). `@rexezuge/contracts` is framework-free
  and imports zod as types only, so its chanfana adapter (`registerContract`) is
  in `http/src/hono` and its client (`createContractClient`) in `web`. That is what lets a consumer adopt
  `shared`/`errors`/`runtime`, or `http`'s framework-free guards and mapper,
  without adopting a web framework. Both stay **optional peers** of `http`
  (required by a repo that imports `/hono`) and devDependencies for its tests.
  Do not let a Hono or chanfana type leak into the root barrel or the other
  eight. A _client-side_ peer is a
  different question: `@rexezuge/web` peers on `react`, `react-dom` and
  `lucide-react`, because a UI kit that refuses to render an icon hands the
  duplication straight back to whoever adopts it.
- **`@rexezuge/web` components take labels as props, never
  `useTranslation`.** The app owns its string catalogue. Icons are the exception,
  for the reason above — so the line is: **glyph in, string out.** `i18next` and
  `react-i18next` are **optional peers** imported by exactly one module,
  `src/i18n.ts` (the `@rexezuge/web/i18n` subpath, `createSpaI18n`); the root
  barrel never re-exports it, and lint refuses either import anywhere else.

## Design charter (load-bearing)

Every API is strict on its lifecycle and open on its extension points: see
[`docs/design-charter.md`](docs/design-charter.md). Public entry methods are
`@final` (new bases refuse an override at construction via `assertFinalMembers`);
features go in through `protected` hooks, options, registries, injected ports and
type parameters. Error envelope, log redaction, run bookkeeping, expiry and
metering are never optional. Each package README carries an **Extending** section.

## Null and undefined (load-bearing)

`null` means **absent**. `undefined` means **not supplied**. One convention, no
exceptions, because the alternative is every caller writing both `=== null` and
`!== undefined` checks and getting one of them silently wrong.

| Position                                 | Convention                                                     | Why                                                                                                        |
| ---------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| D1 layer (`BaseDAO.first`)               | `T \| null`                                                    | It is what `D1Result.first<T>()` returns; an adapter hands back what it was given rather than translating. |
| KV layer (`KvCache.get*`)                | `T \| null`                                                    | Same: `KVNamespace.get()` answers `Promise<string \| null>`.                                               |
| Service / domain layer                   | `T \| null` for "no answer"                                    | One vocabulary from the DAO up, so a DAO's shape never leaks past its own signature.                       |
| Optional argument                        | `arg?: T` — the caller may omit it                             | `undefined` is the value TS assigns to an omitted argument.                                                |
| Optional property on a _returned_ object | `prop?: T`, omitted rather than set to `undefined`             | An explicit `undefined` key serialises differently from an absent one; see `CursorCodec.page`.             |
| **Never**                                | `T \| null \| undefined`, or `?:` combined with `\| undefined` | No caller can narrow it, and every consumer invents its own narrowing.                                     |

Two exceptions, both deliberate and both carrying a comment at the site:

- `UserRow.current_email?: string | null` — a D1 column is genuinely _both_
  optional and nullable, so the type says exactly that.
- `UserRowLike = Pick<…> | null` — a row-or-absent union, because `summarize`
  accepts either and the caller should not have to rewrite it first.

**Never compare a result against `undefined`.** `null` does not equal it, so a
`=== undefined` check silently goes false and reads as "always present" — the
one direction that never looks like a bug. Use truthiness or `== null`.

## Compatibility rules (load-bearing)

- Direction is one-way: **the kit follows the best design; consumer repos adapt
  to it.** A rename that breaks consumers must still ship a migration path.
- A major (the only place a deprecated export is removed) ships `docs/migrations/<major>.md`: an audit of which consumers still import each removal, and what
  to replace it with. `docs/migrations/2.0.md` is the template.
- Renames ship as codemod rows: add the mapping to `codemods/src/mapping.ts`
  **and** a case to `codemods.test.ts` (the suite is the contract; `adopt.ts`
  never edits `package.json` — dependency changes go through a human
  `pnpm install`).

## Releasing

- Packages version in lockstep via the `fixed` group in `.changeset/config.json`.
  Every PR touching `packages/*` must add one changeset file (`pnpm changeset`,
  `minor` for features, `major` for breaking). Highest bump wins; all thirteen move
  together.
- Never write a changeset for an ignored or private package (`ignore` in
  `.changeset/config.json`, `private: true`): it can never version or publish,
  it lingers forever unconsumed, and one file mixing ignored and releasable
  packages makes `changeset status` fail. Document those changes in the PR and
  the curated `CHANGELOG.md` overview instead.
- Flow: merge PRs with changesets → merge the automated `CHORE: Version Packages vX.Y.Z`
  PR (opened by `version.yml` running `pnpm version-packages`, which stamps the
  new lockstep version into the title and closes superseded version PRs) → `Publish`
  workflow runs on `main` push and executes `pnpm changeset publish` (`pnpm release`).
  Never `pnpm -r publish`: without a version bump the registry already holds the
  local version and pnpm no-ops with `There are no new packages that should be published`.
