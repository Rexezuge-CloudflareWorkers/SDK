---
'@rexezuge/cli': minor
'@rexezuge/contracts': minor
'@rexezuge/create-worker': minor
'@rexezuge/d1': minor
'@rexezuge/errors': minor
'@rexezuge/http': minor
'@rexezuge/i18n': minor
'@rexezuge/identity': minor
'@rexezuge/runtime': minor
'@rexezuge/shared': minor
'@rexezuge/testing': minor
'@rexezuge/tooling': minor
'@rexezuge/web': minor
---

Wave 5 consumer feedback. Ten items, additive except where marked as a behaviour change.

- **cli / tooling: repo-owned workflows.** The manifest takes `workflows.repoOwned: [{ file, reason }]` (JSON schema and `ManifestWorkflows` types updated). A declared file is exempt from the `workflows.callers` doctor check only; `reason` is required and non-empty; a declared file that does not exist fails doctor; the CI/CD callers and every file `rexezuge sync` generates or replaces can never be declared (the manifest is invalid). Doctor reports each declared file as an `INFO` line. Needed by Pigeongram's `android-build.yml`.
- **http: BEHAVIOUR CHANGE, WebSocket upgrades are mutations.** `checkOrigin` and the `originGuard` (default `/user/*`) now treat a request carrying `Upgrade: websocket`, whatever its method, as a mutation: same origin rules, fail closed with no `Origin`/`Referer`, `Sec-Fetch-Site` cross-site refused. New export `isWebSocketUpgrade`. Affected consumers: Pigeongram `/user/updates` (its own `socketOriginGuard` hook and `session/origin.ts` wrapper become redundant, and its upgrade clients must send `Origin`, which browsers always do). Edge-Git's `/realtime/ws` is outside `/user/*` and the origin guard, so it is unaffected. No other consumer has an upgrade route under a guarded path.
- **runtime: JSON log sink.** `createJsonSink({ write?, redaction?, now? })` writes one JSON object per line (`level`, `message`, `timestamp`, `scope?`, `fields?`) for Workers Logs. Every value goes through the shared redactor first (default or strict mode) and redaction cannot be switched off in this sink.
- **http / runtime: strict redaction keeps the kit's own log lines.** The error boundary's `Request rejected` / `Request failed with a server error` lines (and the cron dispatcher's status lines) now pass their fields as separate `key=value` string arguments (`type`, `status`, `requestId`, `method`, `route`, `errorName`, `errorCode`) instead of one object, so a strict-mode logger keeps them rather than printing `[redacted object]`. Strict mode itself is unchanged. A consumer that asserted on the old object argument of these lines must assert on the strings.
- **runtime: the default scheduled `TaskLogger` honours `LOG_LEVEL`** (from the run's `env`, then `process.env`, then `setLogLevel`), like the HTTP request logger: `LOG_LEVEL=error` now drops its `warn` lines. Redaction is unchanged.
- **http: `securityHeaders.paths[].appliesTo: 'any'`.** A per-path CSP can apply to every content type and to a `sensitivePaths` match, because it is narrow-only: it is checked directive by directive against the app's own default CSP and anything looser throws at construction. Default `'html'` is unchanged. Replaces Edge-Sonic's local `shareHeaders.ts`.
- **d1: `createColumnCipher({ keys, info? })`** with `seal` / `open` / `sealJson` / `openJson` / `resolveKeys` for a DAO that does not extend `EncryptedDAO`; `EncryptedDAO` is now built on it and the stored format is unchanged (frozen fixture test). With `info` it uses the salted HKDF envelope.
- **tooling: `worker-cd.yml` input `web-build-env`.** Newline `KEY=VALUE` build-time variables for the SPA builds; only `VITE_`-prefixed keys are accepted, a name containing SECRET, TOKEN, PASSWORD or PRIVATE is refused, and any other line fails the step. Lets Pigeongram use the SDK Pages deploy.
- **tooling: vitest aliases.** The manifest-derived `<scope>/web` alias is skipped when `apps/web/src` has no `index.*` file, so an SPA no longer shadows a workspace package of that name.
- **http (tests only): `createApiApp.test.ts` split** under the 400-line god-file limit.
