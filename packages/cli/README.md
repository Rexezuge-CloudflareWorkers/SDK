# `@rexezuge/cli`

The `rexezuge` command for the Rexezuge-CloudflareWorkers family: the repo scripts as subcommands, `doctor` (a conformance score) and `sync` (its auto-fixes).
Dev-only, built on `node:util` `parseArgs`, and run as compiled JavaScript on Node 24 (no `tsx` at runtime).

```bash
pnpm add -D @rexezuge/cli
pnpm exec rexezuge doctor
```

It depends on [`@rexezuge/tooling`](../tooling/README.md) (the scripts and the `.rexezuge.jsonc` manifest) and on `@rexezuge/identity` (its migrations, as SQL text).
Every command takes `--cwd <dir>` (the repo; default `.`) and `--help`, exits **0** on success and **1** on failure or misuse, and prints a machine-readable report with `--json` where it has one.

## Commands

| Command                                                                                                       | What it does                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rexezuge doctor [--json] [--strict]`                                                                         | Family conformance report with a score. Exit 1 when an ERROR check fails (`--strict`: a WARN too).                                                                                                                                                                                                                                                                                      |
| `rexezuge manifest [--json]`                                                                                  | The validated manifest and the CI/CD plan derived from it (what the reusable workflows switch on).                                                                                                                                                                                                                                                                                      |
| `rexezuge sync [--write] [--json]`                                                                            | Repairs what doctor found. A dry run unless `--write`.                                                                                                                                                                                                                                                                                                                                  |
| `rexezuge prepare-wrangler [--check]`                                                                         | Materialize `wrangler.jsonc` from the template (manifest `features.workers`, default `apps/api/wrangler.template.jsonc`), fail if it does not cover the template, then provision the resources it names (env-driven, see tooling). `--check` only runs the coverage comparison against the file on disk. KV bindings come from the manifest's `features.kv`: none declared, none added. |
| `rexezuge init-secrets`                                                                                       | Create the Secrets Store entries `wrangler.jsonc` declares, generate-if-absent. A config that declares none is a no-op.                                                                                                                                                                                                                                                                 |
| `rexezuge backup d1 check\|resolve-target\|encrypt\|upload s3\|upload webdav`                                 | The steps of the reusable `backup-d1` workflow: preflight, target, compress and encrypt, upload and prune.                                                                                                                                                                                                                                                                              |
| `rexezuge migrations verify [--dir <d>] [--json]`                                                             | Names, numbering and digests against `migrations.lock.json`. Read-only: the CI gate.                                                                                                                                                                                                                                                                                                    |
| `rexezuge migrations lock [--dir <d>] [--json]`                                                               | Add-only lock write, then a re-check from disk, so an edited applied migration still exits 1.                                                                                                                                                                                                                                                                                           |
| `rexezuge migrations add-identity [--dir <d>] [--dry-run] [--json]`                                           | Write the next numbered `NNNN_user_identity.sql` from `@rexezuge/identity`.                                                                                                                                                                                                                                                                                                             |
| `rexezuge spa-shell ensure\|verify [--json]`                                                                  | Write the empty stub when absent, or reject a missing, stubbed or half-refreshed SPA shell.                                                                                                                                                                                                                                                                                             |
| `rexezuge god-files [--allowlist <f>] [--fail-on-hard] [--ratchet] [--json]`                                  | The 300 / 400 line guard; the manifest's `quality.godFiles` may only lower the limits. An allowlist entry may record its size (`{ file, lines }`): a listed file may not grow, and `--ratchet` (alias `--update`) rewrites the allowlist so it only ever lowers.                                                                                                                        |
| `rexezuge locales validate [--dir <d>] [--base <tag>] [--shape <s>] [--call-sites <d>] [--tags <f>] [--json]` | Key parity, empty values and `{{placeholder}}` parity across locale bundles; optionally call sites and tags.                                                                                                                                                                                                                                                                            |

`--dir` defaults to the manifest's `features.d1.migrationsDir` (then `migrations`) for `migrations`, and to `apps/web/src/locales` for `locales`.

### `locales validate` and what counts as a bundle

Only locale bundles are read: a directory or a `.json` / `.ts` file named like a locale tag (`en`, `pt-BR`, `zh-Hans`). `*.test.*` and `*.spec.*` files, `index.ts`, snapshot directories and helpers living beside the bundles are ignored, so a locale-parity test can sit in the locales directory.

### `prepare-wrangler` template coverage

A `WRANGLER_JSONC` override outlives the template it was copied from, and nothing injects a missing binding at deploy time: the worker deploys with the path that needed the queue, workflow, Durable Object or secret silently dead. So `prepare-wrangler` fails, after the patches and before provisioning anything, when the config does not declare something the template does. Coverage is **presence by identity, never by value**: the binding (or Durable Object `name`, Durable Object migration class, cron, var name, `secrets.required` entry), because a deployment supplies its own ids and domains. A config may declare more than the template. The comparison is generic (any top-level array of `binding`/`name` objects, or object with a `binding`, is covered), so a repo's `scripts/deploy/check-wrangler-coverage.ts` and its `pre-deploy` step can be deleted; error messages name fields and keys, never a value. `rexezuge prepare-wrangler --check` runs only this comparison against the `wrangler.jsonc` on disk (no write, no provisioning, no network).

Template and config paths in `features.workers` are **relative to the repo root** (the directory holding `.rexezuge.jsonc`), not to the file that names them; a missing template fails with a message that says so.

### Legacy lock format

Pre-kit repos wrote `migrations.lock.json` as a map (`{ "<file>": "sha256:<digest>" }`). `migrations verify` reports it as a failure that names the fix (`run rexezuge migrations lock`) rather than crashing; `migrations lock` upgrades it to the kit format (`migrations: [{ name, sha256 }]`) and keeps every digest verbatim, so a file edited after it was locked is still reported as changed. A lock of any other shape is refused, never guessed at.

### `migrations add-identity`

The family's hand-written `NNNN_user_identity.sql` files all do what the kit's upgrade migration does for a `users` table that predates the identity columns.
The command picks by what the migrations directory already holds:

- **No `users` table:** writes the fresh canonical schema (`users` and `user_emails`).
- **A legacy `users` table:** writes the additive upgrade (`id`, `current_email`, the `user_emails` backfill), with a header that reminds you to append one phase per legacy table that references `users(email)`.
- **Identity tables already present** (`user_emails` created, `current_email` added, or a file named `*user_identity*`): it **refuses** with exit 1 and names the file. Applying it twice is not additive.

It never edits an existing file and never runs the lock; run `rexezuge migrations lock` next.

## `rexezuge doctor`

A registry of checks, each with an id, a severity (`error` or `warn`), a message, a fix hint and whether `sync` can repair it. The score is
`floor(earned / total * 100)` with errors weighted 3 and warnings 1; checks that do not apply (no D1, no lockfile) are left out of both sums.
100 means every applicable check passed. The CLI's own version is the "current SDK minor", so the comparison is offline.

| Group     | Checks (ids)                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Manifest  | `manifest.valid`; `manifest.legacy-bindings` (warn): a non-UPPER_SNAKE binding kept through `legacyName` / `legacyBindings`; disable it with a reason                                                                                                                                                                                                                                                                    |
| Versions  | `catalog.present`, `catalog.no-overrides`, `catalog.protocol` (`catalog:` in every package.json), `catalog.temp-link` (warn), `lockfile.single-version`, `sdk.current` (warn)                                                                                                                                                                                                                                            |
| Vendored  | `vendored.<name>` for `wrangler-config`, `backup`, `verify-migrations`, `god-files`, `init-secrets`, `prepare-wrangler`, `cloudflare-workers-mock`, `pages-function`, `use-current-user`, `use-spa-language`, `spa-i18n`, `base-route`, `cron-worker`, `pruning-task`, `logger`, `http-hardening`                                                                                                                        |
| Presets   | `presets.eslint`, `presets.vitest`, `presets.tsconfig`, `presets.prettier`, `presets.vite` (warn)                                                                                                                                                                                                                                                                                                                        |
| Workflows | `workflows.callers`: every `.github/workflows/*.yml` calls `Rexezuge-CloudflareWorkers/SDK/.github/workflows/*`, except files the manifest declares in `workflows.repoOwned` (`{ file, reason }`; each is reported as an `INFO` line, a declared file that is missing fails, and the CI/CD callers can never be declared); `workflows.stale-actions` (warn): an unreferenced `setup-env` / `retry-step` composite action |
| Files     | `files.license`, `files.agents`, `files.claude-symlink`, `files.migrations-lock` (with D1), `files.editorconfig` (warn), `files.node-version` (warn), `scripts.canonical` (warn)                                                                                                                                                                                                                                         |

Vendored detection uses a path pattern plus a content test, not hashes (a copy drifts the moment it is copied): a file at a known path is flagged unless it
already delegates to the kit (it mentions `@rexezuge/`, or for `CronTasksWorker.ts` extends `CronTasksDurableObject`). The repo's own destination code
(`s3-prune`, `upload-s3`, ...) is never matched.

### Temporary local links

pnpm rejects `link:` inside a catalog, so a repo testing an unreleased kit fix links it from the **root** `package.json`
(`"@rexezuge/tooling": "link:../SDK/packages/tooling"`). Doctor tolerates exactly that: `catalog.temp-link` is a **warning** ("temporary local link; swap to `catalog:` after
release"), and `catalog.present` / `catalog.protocol` ignore those entries. Everything else stays an error: a `link:` in any other package, a `file:` specifier, or a link to a
non-`@rexezuge` package. `sync` never rewrites a `link:`, `file:` or `workspace:` specifier.

### Extending doctor

Strict on one side, open on the other. A repo adds checks and disables WARN checks through the manifest's `extensions` namespace:

```jsonc
{
  "extensions": {
    "doctor": {
      "checks": "./scripts/doctor-checks.mjs",
      "disable": [{ "id": "files.editorconfig", "reason": "this repo formats with biome" }],
    },
  },
}
```

```js
// scripts/doctor-checks.mjs: an array of checks, or a function (repo) => checks
export default [
  {
    id: 'acme.readme',
    severity: 'warn',
    title: 'README exists',
    message: 'The repo has no README.',
    fix: 'Add one.',
    run: (repo) => (repo.exists('README.md') ? { ok: true } : { ok: false, details: ['README.md'] }),
  },
];
```

- A custom check may be `error` or `warn`; its id must not collide with a built-in. It counts toward the score like any other.
- `disable` takes **WARN** checks only, each with a non-empty `reason` that appears in every report. Disabling an ERROR check, an unknown id or a check with no reason does not disable anything:
  it fails the built-in `doctor.config` check. The kit's ERROR checks cannot be switched off.
- The `repo` argument is read-only: `root`, `files`, `manifest`, `packages`, `workspace`, `read(rel)`, `exists(rel)`, `linkTarget(rel)`.

## `rexezuge sync`

Computes a plan for every failing, auto-fixable check, prints a per-file summary (`M` modified with `+added -removed` lines, `L` symlink, `D` delete) and the score
before and after. **Dry run by default**; `--write` applies it. Fixes compose in memory first, so two repairs to one file (the catalog and the overrides both live in `pnpm-workspace.yaml`) do not overwrite each other.

| Repairs                                  | How                                                                                                                                                                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tsconfig.json`, `apps/*/tsconfig.json`  | Writes `extends` (the `base` / `worker` / `web` preset) as the first key by text edit, so the rest of the file keeps its formatting; drops a `compilerOptions` entry only when it is exactly what the preset already sets                          |
| Prettier                                 | `"prettier": "@rexezuge/tooling/prettier"`; deletes `.prettierrc` only when it says nothing the preset does not                                                                                                                                    |
| `@rexezuge/*` versions                   | Adds the catalog entries (the **exact** version of this CLI, not a range), rewrites ranges to `catalog:`, removes `overrides` pins; a `link:`/`file:`/`workspace:` specifier, and a package this SDK does not publish, are left alone and reported |
| `CLAUDE.md`, `.nvmrc`, scripts           | Symlink to `AGENTS.md` (never over a distinct regular file); `24`; the canonical script names that are missing                                                                                                                                     |
| `functions/[[path]].ts`                  | Becomes `export { onRequest } from '@rexezuge/tooling/pages-proxy';`, only when the file is the proxy (it names `API_WORKER`)                                                                                                                      |
| `test/mocks/cloudflare-workers.ts`       | Becomes `export * from '@rexezuge/testing/cloudflare-workers';` (rewritten, not deleted: suites import it by path)                                                                                                                                 |
| `.github/workflows/*.yml`                | Replaced with the thin caller for the workflow's family name (`continuous-integration` to `worker-ci`, and so on)                                                                                                                                  |
| `.github/workflows/backup-main.yml`      | Created when no workflow calls the reusable `backup-main` (a warning-level check, `workflows.backup-main`). The caller is secrets-gated: with none of the `BACKUP_REPO_*` secrets set it skips                                                     |
| `scripts/*` prepare / init copies        | The vendored `prepare-wrangler-config` and `init-secrets` are deleted; then `scripts/tsconfig.json` and the `typecheck:scripts` script too, only when no TypeScript file is left under `scripts/`                                                  |
| `.github/actions/{setup-env,retry-step}` | Deleted when no remaining workflow references them (a workflow sync replaces does not count); no other action is ever touched                                                                                                                      |

Every file `sync` writes ends with exactly one newline. `sync` never deletes domain code. A vendored file is rewritten only when the replacement is a pure re-export; every other vendored copy is reported by doctor and left to you,
because replacing a local hook or base class is a code change, not a config change (the codemods in `codemods/` cover the import rewrites).
A fix that declines (a Pages function that is not the proxy, a `.prettierrc` with custom options) leaves the check failing and `sync` exits 1.

The caller workflows target the SDK's reusable workflows, tagged `v1` (`uses: Rexezuge-CloudflareWorkers/SDK/.github/workflows/worker-ci.yml@v1`); see
[`docs/workflows.md`](../../docs/workflows.md) for the inputs, secrets and the `extra-gates` extension point. A caller is replaced only when the file is not already one,
so inputs a repo adds under `with:` survive a later `sync`.

## `rexezuge manifest`

`rexezuge manifest [--json]` prints the validated `.rexezuge.jsonc` and the plan derived from it: `d1`, `d1Binding`, `web`, `pages`, `spaShell`, `background`, `backupD1`,
plus two facts read from the repo (`locales`: `apps/web/src/locales` has files; `integration` / `webTests`: the root `package.json` defines `test:integration` / `test:web`),
`webFilter` (`<scope>/web`), `webBuildScript` (`features.web.buildScript`, else empty), `pagesProject` (`features.web.pagesProject`, else empty), `pagesProjectDefault` (`<name>-web`) and the `jobs` list. The reusable workflows' `plan` job runs it and publishes every non-array field as an output.
It exits 1 when the manifest is missing or invalid.

## `rexezuge backup d1`

The steps of the reusable `backup-d1` workflow, secrets from the environment: `check` (the manifest's `features.backupD1` and the destination secrets; fail-closed without `BACKUP_ENCRYPTION_KEY`),
`resolve-target` (the database from `wrangler.jsonc`, refusing one created in the same run), `encrypt` (compress, then AES-GCM, removing the plaintext) and
`upload s3|webdav` (store under `<manifest name>/production`, then prune by `BACKUP_RETENTION_DAYS`).

## Programmatic use

```ts
import { runDoctor, runSync, run, callersFor } from '@rexezuge/cli';

const report = await runDoctor(process.cwd()); // { score, errors, warnings, findings }
```

`run(argv, io)` is the whole command line as a function (it never calls `process.exit`), which is how the tests drive it.

## Extending

| You want                               | Door                                                   |
| -------------------------------------- | ------------------------------------------------------ |
| A repo-specific conformance check      | `extensions.doctor.checks` in `.rexezuge.jsonc`        |
| To silence a WARN check, with a reason | `extensions.doctor.disable`                            |
| A different migrations or locales dir  | `--dir`, or the manifest's `features.d1.migrationsDir` |

Closed: the ERROR checks, the score's arithmetic, the exit codes, and `sync`'s rule that domain code is never deleted. See the [design charter](../../docs/design-charter.md).

## Verifying this package

```bash
pnpm --filter @rexezuge/cli build
pnpm --filter @rexezuge/cli typecheck
pnpm --filter @rexezuge/cli test:coverage
```
