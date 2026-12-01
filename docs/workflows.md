# Reusable Workflows

A family repo carries no pipeline of its own. Its `.github/workflows/*.yml` are **callers**: about a dozen lines each (triggers, permissions, one `uses:` and the secrets it needs, mapped by name) that run a reusable workflow from this repository, pinned to the moving major tag:

```yaml
name: Continuous Integration

on:
  push:
    branches: [main]
  pull_request:
  repository_dispatch:
    types: [upstream-sync]
  workflow_dispatch:

jobs:
  worker-ci:
    permissions:
      contents: write
      pull-requests: write
    uses: Rexezuge-CloudflareWorkers/SDK/.github/workflows/worker-ci.yml@v1
```

`worker-ci.yml` reads no secret beyond the automatic `GITHUB_TOKEN`, so its caller has no `secrets:` block. The CD caller maps `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and the optional `EXTERNAL_SECRETS_JSON`; see [Secrets](#secrets-and-cross-organization-callers).

`rexezuge sync --write` writes the callers (replacing a full copy of the same pipeline), `rexezuge doctor` fails a repo whose workflows are not callers (`workflows.callers`; a pipeline that cannot be a caller, such as an Android build, is declared in the manifest as `workflows.repoOwned: [{ file, reason }]`, which exempts that file from this check only and is reported as an info line; the CI/CD callers can never be declared), and `create-worker` scaffolds them. The templates live in `packages/tooling/src/github/workflows/`; a test keeps them identical to what `sync` writes.

This is the design charter applied to CI: **strict on the lifecycle, open on the extension points.**

| Strict (always runs, no input switches it off)                                                                             | Open (the repo extends)                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `format:check`, `lint:check`, `typecheck`, `test:coverage` (the manifest's floor), `god-files`, `rexezuge doctor --strict` | `extra-gates` commands, `pre-deploy` commands, `node-version`, `locales-args`, `worker-configs`, `web-filter`, the `with:` block of the caller |
| `migrations verify` when the manifest has `features.d1`; `spa-shell verify` when `features.web.spaShell`                   | Which repo scripts exist (`test:integration` and `test:web` switch their jobs on)                                                              |
| SHA-pinned actions, minimal `permissions`, concurrency groups, timeouts                                                    | The caller's triggers and cron times                                                                                                           |

## How the manifest drives the jobs

Each pipeline starts with a `plan` job: checkout, install, then `pnpm exec rexezuge manifest --json`, whose plan fields become job outputs. A repo with no valid `.rexezuge.jsonc` fails there on purpose (add one with `rexezuge sync`/`create-worker`, or by hand). The plan:

| Output                                           | Source                                                     | Switches                                                              |
| ------------------------------------------------ | ---------------------------------------------------------- | --------------------------------------------------------------------- |
| `d1`, `d1Binding`, `d1Database`, `migrationsDir` | `features.d1`                                              | `migrations` (CI), `d1 migrations apply` (CD)                         |
| `web`, `pages`, `spaShell`                       | `features.web`                                             | `spa-shell` or `build-web` (CI), the SPA build and the Pages job (CD) |
| `locales`                                        | files under `apps/web/src/locales`                         | `locales`                                                             |
| `integration`, `webTests`                        | root `package.json` defines `test:integration`, `test:web` | `integration`, `web-tests`                                            |
| `backupD1`                                       | `features.backupD1`                                        | `backup-d1` (its `check` step reports "nothing to back up" otherwise) |
| `webFilter`, `webBuildScript`                    | `<scope>/web`, `features.web.buildScript` (else empty)     | the SPA build: a root script when set, else the package's `build`     |
| `pagesProject`, `pagesProjectDefault`            | `features.web.pagesProject` (else empty), `<name>-web`     | the Pages project (see `worker-cd.yml`)                               |

Run `pnpm exec rexezuge manifest` locally to see exactly what a push would run.

## The workflows

All take `node-version` (default `'24'`). Secrets come from the caller, which maps each one the workflow declares by name (see [Secrets](#secrets-and-cross-organization-callers)); repository variables (`vars.*`) are the caller repository's.

### `worker-ci.yml`

Jobs: `plan`, `format`, `lint`, `typecheck`, `test`, `integration`, `web-tests`, `god-files`, `migrations`, `locales`, `build-web` or `spa-shell`, `doctor`, `extra-gates`, `dependabot-auto-merge`, `dispatch-upstream-sync-deployment`. One job per gate, so a red run names the tool and a re-run repeats only that gate.

| Input          | Default | Meaning                                                                                                    |
| -------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `coverage`     | `true`  | `test:coverage` (enforces the floor) or plain `test`. Set `false` only to bisect.                          |
| `locales-args` | `''`    | Extra `rexezuge locales validate` arguments (`--base en --call-sites apps/web/src`).                       |
| `web-filter`   | `''`    | pnpm filter of the SPA; defaults to `<manifest scope>/web`.                                                |
| `extra-gates`  | `''`    | One shell command per line (`#` lines and blanks ignored); each becomes its own job, `Extra Gate (<cmd>)`. |

**Extra gates** are where repo-specific jobs go. Each runs after checkout and `pnpm install`, as `bash -euo pipefail`, with no secrets. Examples from the family:

```yaml
jobs:
  worker-ci:
    uses: Rexezuge-CloudflareWorkers/SDK/.github/workflows/worker-ci.yml@v1
    with:
      extra-gates: |
        pnpm run check:dead-code
        pnpm --filter @mail-otter/web build && pnpm run verify:kit-css
        pnpm run test:floci
```

A job that needs a service container or secrets does not fit here: keep it as a repo-owned workflow job next to the caller.

**Required permissions** on the calling job: `contents: write` and `pull-requests: write` (Dependabot auto-merge; the upstream-sync deploy dispatch). The caller template sets them.

**The SPA build** (`build-web`, and the CD builds) runs `pnpm --filter <web> run build`, or, when the manifest sets `features.web.buildScript`, `pnpm run <that root script>` (use it when the repo wraps the build: `"build:web": "pnpm run verify:tailwind && pnpm --filter @app/web build"`).

**Dependabot auto-merge** runs only for pull requests Dependabot opens, only for the `kit`, `toolchain` and `cloudflare` groups, only when every update in the PR is a patch or a minor (a major, or an update Dependabot cannot classify, waits for a human), and only after every gate that ran is green. The group comes from `dependabot/fetch-metadata`'s `dependency-group` output (SHA-pinned), that is, from the `groups:` key of `dependabot.yml`, not from the branch name; keep the template's group names. Any other group, or an ungrouped PR, waits for a human.

### `worker-cd.yml`

Triggered by the caller's `workflow_run` (the CI workflow, named exactly `Continuous Integration`), `workflow_dispatch`, or the deploy stage of an upstream sync. It deploys the **SHA CI approved**, not the tip of main. Jobs: `plan`, `deploy-worker`, `deploy-pages` (after the worker, only for `features.web.pages`).

`deploy-worker` runs `rexezuge prepare-wrangler`, `rexezuge init-secrets`, `wrangler d1 migrations apply <binding> --remote` (when d1), the SPA build (when web), `pre-deploy`, a dry run per config as an unretried gate, then the deploys. `init-secrets` is a no-op when the materialized config declares no `secrets_store_secrets` bindings, so a repo without Secrets Store entries still deploys.

| Input                     | Default                            | Meaning                                                                                                                             |
| ------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `worker-configs`          | `./wrangler.jsonc`                 | Wrangler configs to deploy, one per line (several workers: list each; each is the `config` of a manifest `features.workers` entry). |
| `web-filter`              | `''`                               | As in CI.                                                                                                                           |
| `pages-dir`               | `apps/web/dist`                    | The directory Pages serves.                                                                                                         |
| `pages-wrangler-template` | `apps/web/wrangler.template.jsonc` | Copied to `wrangler.jsonc` for the Pages deploy (service bindings) when it exists.                                                  |
| `web-build-env`           | `''`                               | Build-time `KEY=VALUE` lines for the SPA build (worker job and Pages job). `VITE_`-prefixed keys only; see below.                   |
| `pre-deploy`              | `''`                               | Commands (one per line) run before the dry run; they see the Cloudflare credentials only.                                           |

**`web-build-env`** feeds the SPA build its public, build-time configuration (a Pages deploy whose bundle needs `VITE_API_ORIGIN`, a public VAPID key). One `KEY=VALUE` per line; blank lines and `#` comments are skipped. The `Export Web Build Environment` step runs before each SPA build (`Build Web App` in `deploy-worker`, `Build Frontend` in `deploy-pages`) and **fails the run** on any line whose key is not `VITE_[A-Za-z0-9_]+`, or whose name contains `SECRET`, `TOKEN`, `PASSWORD` or `PRIVATE`; it also fails a line with no `=`. That rules out `NODE_OPTIONS`, `PATH` and the Cloudflare credentials by construction. The values are baked into a public bundle and appear in the log, so they are never secrets: the input is a plain workflow input, not a secret, and nothing here can read one. It applies to the two SPA builds only, not to `pre-deploy` or the deploy steps.

**The wrangler template** is the manifest's `features.workers[].template` (default `apps/api/wrangler.template.jsonc`, written to `wrangler.jsonc`); there is no workflow input for it.

**Secrets (declared, `required: false`):** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; both are needed to deploy, and the first step of `plan` (`Verify Cloudflare Credentials`) fails the run, before checkout, naming the one that is empty. **`EXTERNAL_SECRETS_JSON` (optional):** a JSON object from environment variable name to value, for the secrets the manifest declares as `features.secrets.<secret_name>: { "source": "external", "env": "<VARIABLE>" }` (a Telegram bot token, a vendor key: values that exist outside the account). Only the `Initialize Cloudflare Secrets` step sees it; `rexezuge init-secrets` reads just the declared names, creates a secret only when the Secrets Store lacks it (the first deploy), and fails naming the variable, never the value, when it is missing or empty. Later deploys need nothing. **Variables (optional):** `WRANGLER_JSONC`, `WRANGLER_PATCH_JSON`, `WRANGLER_VARS_PATCH_JSON` (wrangler config sources; see tooling's `prepare-wrangler`) and `CLOUDFLARE_PAGES_PROJECT_NAME`.

**The Pages project** is, in order: the manifest's `features.web.pagesProject`, the `CLOUDFLARE_PAGES_PROJECT_NAME` variable, then `<manifest name>-web`. **KV:** `prepare-wrangler` adds and provisions only the bindings in the manifest's `features.kv.bindings`; a repo that declares none gets no KV binding or namespace.

Not covered, on purpose: steps that need extra secrets (Pigeongram's `wrangler secret put` of `TELEGRAM_*` / `VAPID_PRIVATE_KEY`, the Android build). A reusable workflow cannot enumerate arbitrary secrets safely, so those stay in a repo-owned workflow.

### `backup-d1.yml`

Runs when the manifest has `features.backupD1: true`. `check-secrets` (`rexezuge backup d1 check`) then `export-d1` (prepare wrangler, resolve the database, `wrangler d1 export`, compress and AES-GCM encrypt) then `backup-s3` / `backup-webdav` for each configured destination. Nothing configured: the run is green and uploads nothing. A destination without `BACKUP_ENCRYPTION_KEY`: the run fails before any export.

| Secret                                                  | Needed for                                            |
| ------------------------------------------------------- | ----------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`         | the export                                            |
| `BACKUP_ENCRYPTION_KEY` (base64, 32 bytes)              | any destination                                       |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` | S3 (`S3_ENDPOINT`, `S3_REGION` optional)              |
| `WEBDAV_URL`, `WEBDAV_USER`, `WEBDAV_PASSWORD`          | WebDAV (`WEBDAV_VENDOR`, `WEBDAV_BASE_PATH` optional) |
| `BACKUP_RETENTION_DAYS`                                 | optional, default 30                                  |

Backups land under `<manifest name>/production`; the artifact name is `backup_prod_<UTC stamp>.sql.xz.enc`.

### `backup-main.yml`

Mirrors `main` to Azure DevOps and GitLab. Every repo carries a caller (`rexezuge sync --write` and `create-worker` write it; `workflows.backup-main` warns when it is missing), and it is secrets-gated: with no destination configured it skips. The one file serves both roles: the SDK runs it on its own `push` and schedule, and consumers call it (`on: workflow_call`). It uses no composite action, because a relative `./` path in a reusable workflow resolves against the caller's repository. **Secrets:** `BACKUP_REPO_AZURE_DEVOPS_SSH_KEY` + `BACKUP_REPO_AZURE_DEVOPS_REPO_URL`, and/or `BACKUP_REPO_GITLAB_SSH_KEY` + `BACKUP_REPO_GITLAB_REPO_URL`. Unconfigured destinations skip.

### `version-update.yml`

Stamps `.github/.version` and pushes `CHORE: Version Update`; skipped on forks. The caller needs `contents: write`. No inputs, no secrets.

### `upstream-sync.yml`

A fork pulls its upstream and, when there are new commits, sends the dispatch below. Skipped on a repo that is not a fork. The upstream is the fork's parent; inputs `branch` (default `main`) and `upstream` (`owner/repo`, override) exist. The caller needs `contents: write`.

## Secrets and cross-organization callers

`worker-cd.yml`, `backup-d1.yml` and `backup-main.yml` declare every secret they read under `on.workflow_call.secrets`, each `required: false`. Declaring them is what makes `secrets: NAME: ${{ secrets.NAME }}` legal in a caller (GitHub rejects a secret the called workflow does not declare); `required: false` keeps `secrets: inherit` valid and leaves the empty-value check to the preflight, because `required` only checks that the caller passes the name, not that it has a value. `worker-ci.yml`, `version-update.yml` and `upstream-sync.yml` need none.

The caller template maps them explicitly, per workflow:

```yaml
jobs:
  worker-cd:
    permissions:
      contents: read
    uses: Rexezuge-CloudflareWorkers/SDK/.github/workflows/worker-cd.yml@v1
    with:
      pre-deploy: pnpm run seed
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
      EXTERNAL_SECRETS_JSON: ${{ secrets.EXTERNAL_SECRETS_JSON }}
```

**Least privilege.** Explicit mapping is the recommended form everywhere, including inside the organization. `secrets: inherit` hands the called workflow every organization, repository and environment secret the caller has; naming them gives it exactly the ones it declares, and a reader of the caller sees what leaves the repository.

### Cross-organization callers

GitHub's rule for [`jobs.<job_id>.secrets.inherit`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idsecretsinherit): "The `inherit` keyword can be used to pass secrets across repositories within the same organization, or across organizations within the same enterprise." A repository outside the SDK's organization (and enterprise) that calls these workflows with `secrets: inherit` gets an **empty `secrets` context, with no error**: the run starts and a step such as `wrangler` fails later with a generic message. The repository's own secrets are correct; the values never cross the boundary.

The fix is the explicit mapping above. The `Verify Cloudflare Credentials` step in `worker-cd.yml`'s `plan` job turns the symptom into an immediate failure that names the empty secret, and notes that an environment secret does not reach a reusable workflow through `inherit` either.

`rexezuge doctor` flags a caller that still passes `secrets: inherit`: an ERROR (`workflows.caller-secrets-cross-org`) when `GITHUB_REPOSITORY` names an owner other than the SDK's, and a WARN (`workflows.caller-secrets-explicit`, least privilege) otherwise. Run locally, with `GITHUB_REPOSITORY` unset, only the WARN applies. Because `worker-ci.yml` runs `doctor --strict`, that WARN fails CI until the caller is converted. `rexezuge sync --write` converts it: it rewrites only the `secrets: inherit` line (so `with:` stays) and inserts a `secrets:` block when a caller that needs one has none.

## One dispatch event: `upstream-sync`

Three event names (`Upstream Sync`, `Upstream Sync Integration`, `Upstream Sync Deployment`) became one. A `repository_dispatch` of type `upstream-sync` carries a stage in `client_payload.stage`:

1. `upstream-sync.yml` sends `upstream-sync` (no stage). The CI caller runs the gates.
2. When they pass, CI's `dispatch-upstream-sync-deployment` sends `upstream-sync` again with `stage: deploy` (plus the branch and SHA). CI treats that as inactive (every job skips); the CD caller runs the deploy.

CI is the only thing that authorises the deploy of a fork's sync.

## Pinning and the release policy

Third-party actions are pinned to a commit SHA with their release in a trailing comment (`actions/checkout`, `actions/upload-artifact`, `actions/download-artifact`, `actions/setup-node`, `pnpm/action-setup`, `aormsby/Fork-Sync-With-Upstream-action`, `AnimMouse/setup-rclone`). The SDK's own composite actions are referenced in full, `Rexezuge-CloudflareWorkers/SDK/.github/actions/setup-env@v1`, never relatively. `packages/cli/src/workflows.test.ts` enforces this (it stands in for `actionlint`): every `uses:` is a SHA or an SDK `@v1` reference, every job has `timeout-minutes` and `permissions`, the callers reference existing reusable files and declared inputs, and a caller grants at least the permissions its called jobs ask for. Bump a pin by changing the SHA and the comment together.

**`v1` is a moving tag, and it is the workflow-interface major, not the package major.** Callers pin `@v1`, so a fix to a workflow reaches every repo when `v1` moves. The owner creates `v1` once; after that `publish.yml` moves it after every successful release, guarded: only the tag the cli declares (`WORKFLOW_TAG` in `packages/cli/src/workflow-callers.ts`) and only when its number is not above the released major, only a stable version of at least 1.0.0, only when npm has that version, and only forward (never to a commit that is not a descendant of where the tag is). **SDK 2.0.0 is a package-API major and changes no workflow input, job or required secret, so the workflows stay `@v1`** and every `2.x` release keeps moving `v1`; no caller changes. A breaking change to a workflow's inputs, jobs or required secrets is a **new workflow major**: bump `WORKFLOW_TAG` to `v2` in the same change (the release that ships it creates and moves `v2`, and `rexezuge sync` moves callers across); a compatible change ships in a minor under the current tag. Because the reusable workflows call the composite actions at `@v1` too, workflows and actions always move together.

Until `v1` exists, no caller can run.
