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

Wave 3b (Image-Host, CalDAV-Bridge) feedback

- **http**: `securityHeaders: { crossOriginResourcePolicy: { paths: [{ match, policy: 'cross-origin' | 'same-site' }] } }` relaxes `Cross-Origin-Resource-Policy` on public paths (a share link used by a cross-site `<img>`). The default stays `same-origin`. Only a `GET`/`HEAD` answering 2xx or 304 is relaxed; a `sensitivePaths` match never is: an overlap decidable from string entries throws at construction, any other is refused per request.
- **contracts / http / web**: `defineEndpoint({ body: { kind: 'multipart', fields?, files: { name: { maxBytes, mediaTypes, optional? } } } })`. `registerContract` parses `formData()` and answers `400` for an unknown, repeated or mistyped part or a missing file, `413` over a file's `maxBytes`, and `415` for a media type outside the allow-list or bytes that contradict it (PNG, JPEG, GIF, WebP, AVIF and PDF are sniffed; other types are declaration-only). The route alone is admitted by the content-type guard (`multipart/form-data` only), with no `exclude`. OpenAPI documents `multipart/form-data`; `createApiClient` and `createContractClient` pass `FormData` through with no JSON encoding and no `Content-Type`. `400`, `413` and `415` are implied errors.
- **http**: a contract keeps an empty query value as `''` (`?q=`); chanfana alone turned it into `null`.
- **tooling / cli**: `features.secrets: { <secret_name>: { source: 'external', env } }` declares a secret `init-secrets` cannot generate. It is created from `env` when the store lacks it, fails naming the variable (never the value) when it is unset or empty, and is never replaced. `worker-cd.yml` declares an optional `EXTERNAL_SECRETS_JSON` (variable name to value), exposed to the `Initialize Cloudflare Secrets` step only. The cd caller template and `rexezuge sync`'s secret mapping now include it.
- **http**: `errors.shapes[].toBody` may return `errorDocument(body, contentType)` for a non-JSON body (`application/xml`, `text/xml`, `application/problem+json`, `application/problem+xml`, `text/plain`), e.g. `DAV:error` XML. Status, `Allow`, `Retry-After`, security headers and redaction stay kit-owned. `escapeXml` is exported for the interpolated values.
- **http**: rejecting a `FormData` request body (`413`) no longer raises "ReadableStream is already closed" under Node's undici; the body discard and the streaming cap tolerate a closed, errored or locked stream.
