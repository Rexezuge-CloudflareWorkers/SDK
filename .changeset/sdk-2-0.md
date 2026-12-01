---
'@rexezuge/cli': major
'@rexezuge/contracts': major
'@rexezuge/create-worker': major
'@rexezuge/d1': major
'@rexezuge/errors': major
'@rexezuge/http': major
'@rexezuge/i18n': major
'@rexezuge/identity': major
'@rexezuge/runtime': major
'@rexezuge/shared': major
'@rexezuge/testing': major
'@rexezuge/tooling': major
'@rexezuge/web': major
---

SDK 2.0: removes the deprecated 1.x surface, enforces every `@final` member at construction, and makes new repos scaffold-only. Full guide, with the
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
