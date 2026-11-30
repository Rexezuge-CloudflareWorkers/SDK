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

Wave 3 (AWS-AccessBridge, Agent-Router) feedback

- **runtime**: `redactingSink(inner, options?)` is exported. It redacts by key name (authorization, cookie, password, secret, token, api/access/private key, session, credential, signature; any depth, objects, arrays, Error props, Headers, Map) and by value pattern (Bearer, JWT, AWS key ids, `sk-` keys, `token=` pairs). It handles cycles, caps depth and size, never throws and never mutates. Options only add keys and patterns. The core is `createLogRedactor` in `@rexezuge/shared`; `@rexezuge/runtime` now depends on `@rexezuge/shared`, and `@rexezuge/http`'s default request logger redacts through the same core (no raw mode).
- **http**: `securityHeaders` / `createApiApp({ securityHeaders })` take `scriptHashes` (sha256/384/512 only) or a per-request `scriptNonce`, plus `strictStyles`; `inlineScriptHashes(html)` computes hashes. `rexezuge spa-shell verify` warns on inline scripts.
- **http**: `hardening.maxBodyBytes` accepts `(env) => number | { default, paths }`, resolved per request; an invalid value fails closed with a 500.
- **contracts / http / web**: `defineEndpoint({ status: 201 | 202 | 203 })`; `registerContract` answers it, OpenAPI documents it, the client accepts it. 204 means no body.
- **http**: `errors.shapes: [{ match, toBody }]` shapes the error body per path for the boundary, the 404 and every guard, auth and rate-limit rejection. Status, headers, masking and logging stay kit-owned.
- **http**: `apiKeyAuth` `verify` may return `{ keyId, applicationId? }`, publishing `AuthenticatedKeyId` and no user; `authenticatedKeyId(c)` reads it. Contract `auth: 'apiKey'` accepts it. The identity rate limit keys on it.
- **http**: `routes(app, { registerContract })` is bound to `createApiApp<E, V>`'s types, so handler `c.env` survives an `app` that collapses to `any`.
- **tooling / cli**: `features.d1.legacyName` + `reason` and `features.kv.legacyBindings` allow a non-UPPER_SNAKE binding with a written reason; doctor reports WARN `manifest.legacy-bindings`.
- **docs**: rate-limit buckets are per limiter (per app instance), not module-global.

Behaviour changes (secure defaults):

- `createLogger`'s default sink is now `redactingSink(consoleSink)`. Log arguments are redacted and capped; `consoleSink` is the raw opt-out.
- The default HTML CSP is `script-src 'self'`, without `'unsafe-inline'`. A shell with inline scripts must pass `scriptHashes` or `scriptNonce`. The `/docs` page now admits its boot script by hash; `DOCS_CONTENT_SECURITY_POLICY` is deprecated and no longer sent.
- `@rexezuge/http`'s default request logger (used when `logger` is not given) now redacts its arguments.
- The `/user/*` accessAuth binding-rejection debug log now carries only the error class name.
- The 404 handler and the rate-limit 429 now go through the error boundary (`errors.headers` / `toResponse` / `shapes` apply; a warn log line is emitted).
- `apiKeyAuth` answers 401 for a blank or oversized (over 256) principal id.
