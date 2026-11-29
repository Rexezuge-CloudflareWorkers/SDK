---
'@rexezuge/http': minor
'@rexezuge/web': minor
'@rexezuge/errors': minor
---

Second pilot (Durable-DAV) feedback.

- `http`: `createApiApp({ routes })` receives `{ hono }` as a second argument, the raw Hono instance at the same slot, so custom verbs (PROPFIND, MKCOL, LOCK, ...) register behind every guard and the error boundary.
- `http`: `hardening.maxBodyBytes` also takes `{ default, paths: [{ match, maxBytes }] }` (first match wins, `sensitivePaths` matcher semantics). Streamed bodies, including JSON that chanfana parses, are capped.
- `http`: `hardening.contentType.exclude` and `hardening.origin.exclude` carve paths out of a guard; the patterns are logged once at startup. `rateLimits[].exclude` does the same for a rule. `PathMatcher` and `pathMatcher` are exported.
- `web`: `createApiClient` keeps the server's `Exception.Type` on `error.type` and picks the class by it when the catalog knows it (a retryable `DatabaseError` stays a `DatabaseError`). New export `serviceErrorFromResponse(response, options)` for non-JSON planes.
- `errors`: `INTERNAL_ERROR_TYPE` (`'InternalError'`) is exported. Both 500 wire types (`InternalError` for an untyped throw, `InternalServerError` for the catalog class) are unchanged and documented.
