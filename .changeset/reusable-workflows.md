---
'@rexezuge/cli': minor
'@rexezuge/tooling': minor
'@rexezuge/create-worker': minor
---

The family's reusable GitHub workflows (RFC 0001, "Repo workflows"). The SDK repository now ships `on: workflow_call` pipelines that a consumer calls instead of copying: `worker-ci.yml`, `worker-cd.yml`, `backup-d1.yml`, `backup-main.yml` (the same file the SDK runs on its own schedule), `version-update.yml` and `upstream-sync.yml`. They are consumed as `Rexezuge-CloudflareWorkers/SDK/.github/workflows/<name>.yml@v1`; the owner moves the `v1` tag after each release (`publish.yml` does it, guarded to the released major). See `docs/workflows.md`.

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
