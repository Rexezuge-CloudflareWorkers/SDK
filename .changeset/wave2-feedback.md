---
'@rexezuge/tooling': minor
'@rexezuge/http': minor
'@rexezuge/d1': minor
'@rexezuge/contracts': minor
'@rexezuge/web': minor
'@rexezuge/cli': minor
'@rexezuge/errors': minor
'@rexezuge/runtime': minor
'@rexezuge/shared': minor
'@rexezuge/i18n': minor
'@rexezuge/identity': minor
'@rexezuge/testing': minor
'@rexezuge/create-worker': minor
---

Wave 2 (Mail-Bee, Mail-Meow, Mail-Otter) feedback.

- `cli`/`tooling`: `migrations verify` no longer crashes (`c.migrations.map is not a function`) on the legacy map-format lock (`{ "<file>": "sha256:<digest>" }`). `verify` fails with a message that names `rexezuge migrations lock`; `lock` upgrades to the kit format and keeps every digest verbatim (a file edited after locking is still reported). An unrecognised lock shape is refused.
- `cli`/`tooling`: `prepare-wrangler` checks template coverage. After the patches and before provisioning, the config must declare every binding (any top-level `binding`/`name` array or object), Durable Object name and migration class, queue producer/consumer, cron, var and `secrets.required` entry the template declares (presence by identity, never values; messages name fields only). `rexezuge prepare-wrangler --check` runs only that comparison against the file on disk. Repos can delete `scripts/deploy/check-wrangler-coverage.ts` and its `pre-deploy` step. Template and config paths are documented, and validated at run time, as repo-root-relative.
- `tooling`: `ProxyEntry` takes `headers` and `origin: true`. `origin` rewrites `Origin` (and `Referer`, path kept) to the proxied worker's origin so local `/user` mutations pass the origin guard. Dev only; refused for a non-loopback target and alongside an `Origin`/`Referer` header; header control characters are refused.
- `d1`: `encryptSecretSalted` / `decryptSecretSalted` (HKDF-SHA-256 over the 32-byte master key, random 16-byte salt and 12-byte IV, required `info` string), byte-compatible with the Mail-Bee / Mail-Otter email-action envelope, with fixtures produced by that code. Fail closed on a bad key length, a wrong key or `info`, tampering or a malformed envelope; fixed error messages, no key material.
- `http`/`contracts`: a contract endpoint's `auth` emits OpenAPI `security`, and `createApiApp` registers `components.securitySchemes`: `CloudflareAccess` (apiKey in the `Cf-Access-Jwt-Assertion` header) and `ApiKey` (bearer) by default, replaceable per surface through `docs.security` (header, cookie, or a documented path key). `public` emits none. `schemaFromEndpoint` / `routeFromEndpoint` take the scheme names; the fail-closed 401 is unchanged.
- `http`/`web`: `zod` is an optional `peerDependency` (`^4.4.3`) of `http` and `web` (as `contracts` already was), still a devDependency for the SDK's own tests, so a consumer keeps one copy.
- `tooling`: `locales validate` reads only entries named like a locale tag; `*.test.*`, `*.spec.*`, `index.ts` and helper directories in the locales directory are ignored.
- `http`: `hardening.contentType.allowEmptyBody` (a `PathMatcher` list). On matched paths only, a request with no body (Content-Length 0, or none and an empty stream) passes whatever its Content-Type (Microsoft Graph's handshake). Emptiness is read from the stream, so a non-empty body is still checked (fail closed). Never on by default; patterns logged at startup like `exclude`.
- `web`: `CurrentUserGate` over `useCurrentUser` (loading; sign-in on 401/403 only; a retry screen calling `reload` for any other error; children), with `renderLoading` / `renderUnauthorized` / `renderError` slots. `@rexezuge/web/i18n` ships kit-owned labels in all twelve supported locales (`CURRENT_USER_GATE_STRINGS`, `currentUserGateLabels`, `useCurrentUserGateLabels`) and `LocalizedCurrentUserGate`, so apps add no locale keys.
- `http`: guard rejections (403 origin, 415 content type, 413 size, 405 method) cancel the request body they will not read, and the streaming body cap (now the kit's own, no longer Hono's `bodyLimit`) cancels the reader it stops at, so an abandoned stream no longer surfaces as an unhandled rejection under `vitest-pool-workers` after the right envelope was answered. A consumer's 4xx `onUnhandledError` filter can be removed.
