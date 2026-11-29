# @rexezuge/create-worker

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
  - @rexezuge/cli@1.14.0
  - @rexezuge/tooling@1.14.0
