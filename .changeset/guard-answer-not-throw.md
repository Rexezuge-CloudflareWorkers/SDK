---
'@rexezuge/cli': patch
'@rexezuge/contracts': patch
'@rexezuge/create-worker': patch
'@rexezuge/d1': patch
'@rexezuge/errors': patch
'@rexezuge/http': patch
'@rexezuge/i18n': patch
'@rexezuge/identity': patch
'@rexezuge/runtime': patch
'@rexezuge/shared': patch
'@rexezuge/testing': patch
'@rexezuge/tooling': patch
'@rexezuge/web': patch
---

Fix `@rexezuge/http/hono`: a request rejected by a hardening guard (405, 413, 415, 403) was answered correctly but also reported as an unhandled rejection under `@cloudflare/vitest-pool-workers`, because the guard threw and Hono's `onError` only attached a handler a tick later. `methodGuard`, `bodyLimitGuard`, `contentTypeGuard` and `originGuard` now answer the rejection directly through `respondWithError` with the app's error options (envelope, log line, `Allow` and `Retry-After` unchanged; security headers and request id still applied), and the wrappers await the inner guard. `ERROR_OPTIONS_KEY` moves to `errorHandler.ts` (still exported from `createApiApp`).
