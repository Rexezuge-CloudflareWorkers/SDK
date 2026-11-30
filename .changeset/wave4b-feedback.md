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

Wave 4b feedback

- **http (fix)**: the request body cap streams. A body with no `Content-Length` (or one next to `Transfer-Encoding`) is no longer read into memory before routing: the handler receives a pass-through stream that counts bytes, so a chunked 5 GiB upload under a 5 GiB cap costs one chunk. A body that ends or overflows inside the first 64 KiB is decided before the handler starts (`413`); a later overflow errors the stream with a `PayloadTooLargeError`, and the kit answers `413` even when the handler swallowed the error and answered `500`. The declared-length fast path is unchanged.
- **http**: `hardening.contentType.allowByPath: [{ match, allow: 'any' }]` accepts any (or no) content type on a path while the body cap, method and origin guards still apply. Wildcards inside type strings stay forbidden; a multipart contract route still wins. Use it instead of `exclude` for an arbitrary-type upload plane.
- **http**: `errors.shapes[].toBody(error, request)` receives a read-only `{ url, method, headers, locale? }` (credential headers omitted, no body); `errors.locale` overrides the `Accept-Language` derivation. The one-argument form keeps working.
- **http**: `securityHeaders.paths: [{ match, contentSecurityPolicy?, referrerPolicy? }]`, narrow-only per-path rules applied after the defaults. The CSP is validated at construction (`default-src` and `frame-ancestors` required; no `'unsafe-eval'`, bare `*`, `http:`, or `'unsafe-inline'`/`data:`/`blob:`/wildcard for scripts), and a `sensitivePaths` match is never weakened.
- **http**: `readRequestBody(request, { maxBytes, encodings? })` and `requestBodyStream` honour `Content-Encoding` identity/gzip/x-gzip (`415` otherwise), check the gzip magic up front (`400`), and cap the inflated size (`413`) without holding more than `maxBytes` plus one chunk.
- **http**: the `errors.dailyLimit` detector result may carry a `message` (string, sanitised, 200 characters at most) that is exposed on the 503.
- **d1**: `EncryptedDAO` accepts a key provider `() => string | string[] | Promise<...>`, resolved lazily once per instance and cached (a failure is not cached). The sync form is unchanged.
- **tooling / cli**: the `god-files` allowlist is a ratchet. Entries may record `{ file, lines }`; a listed file that grows fails the check, one under the soft limit is reported removable, and `rexezuge god-files --ratchet` (alias `--update`) only ever lowers the records (a plain path list migrates by recording current sizes).
- **web**: `TypeToConfirmModal` takes an optional `cost` node rendered above the confirmation input. README fixes: `useCurrentUser` defaults to `/user/me`, and `createSpaI18n` initializes asynchronously (`await spaI18n.ready`).
