---
'@rexezuge/tooling': minor
'@rexezuge/http': minor
'@rexezuge/runtime': minor
'@rexezuge/contracts': minor
'@rexezuge/web': minor
'@rexezuge/cli': minor
'@rexezuge/create-worker': minor
---

Wave 1 (Records-Provider, Discord-Telegram-Bridge) feedback.

- `tooling`: `defineRepoLintConfig` omits the browser-globals block when the manifest has no browser dirs (it emitted `files: []`, which ESLint rejects).
- `tooling`/`cli`: the wrangler template is manifest-driven. `features.workers: [{ template, config? }]` (schema, validator) drives `prepare-wrangler` and `init-secrets`; the default stays `apps/api/wrangler.template.jsonc` to `wrangler.jsonc`. List each `config` in `worker-cd.yml`'s `worker-configs`.
- `http`: the method guard's `405` carries `Allow: <hardening.methods>`. New export `MethodGuardError`; `mapError` copies its `allow` onto the response.
- `runtime`: the worker bases' default `reportUnhandled` is redacted (static message plus `{ errorName, errorCode? }`, never the message, stack or value). Override the hook to receive the raw error in a sink you control. Behaviour change: a log line that used to print the error now prints its name.
- `contracts`/`http`/`web`: a trailing wildcard path segment (`/:path*` or `/*`) is a typed param, and `response: { kind: 'text', mediaType? }` declares a text body (OpenAPI `text/plain`, the client resolves a string). `createApiClient`'s `request` takes `responseType: 'text'`.
- `cli`: `sync` deletes vendored `prepare-wrangler-config` / `init-secrets` copies, then the orphaned `scripts/tsconfig.json` and `typecheck:scripts` when no TypeScript is left under `scripts/`, and creates the secrets-gated `backup-main.yml` caller when missing (new warn check `workflows.backup-main`; `callersFor` and `create-worker` include it).
- `web`: test-only hardening (fake timers in the copy-reset test, a 15 s test timeout).
