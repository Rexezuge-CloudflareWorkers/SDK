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

Wave 4a feedback

- **web**: `cn` no longer treats every arbitrary value `[...]` as a length. Only an explicit `length:`/`number:` hint, a leading digit/sign/dot with an optional CSS unit, or `calc(`/`min(`/`max(`/`clamp(` merges; `var(...)`, `#hex`, `rgb(`/`hsl(`/`oklch(`, a `color:` hint and anything unknown stay in source order. `border border-[var(--c)]`, `ring-2 ring-[var(--c)]` and `focus-visible:ring-2 focus-visible:ring-[var(--x)]` keep both classes, so the kit's Button, Card and Input keep their border and focus ring. When `configureClassMerge` registered a merger, the kit's built-in merge is skipped entirely (flatten, dedupe, then the merger).
- **shared / runtime / http**: strict log redaction, `{ mode: 'strict' }`, an allowlist for repos that relay user content: every non-primitive argument becomes `[redacted object]`, an `Error` becomes `[Name]`, strings (the message included) still go through key/pattern redaction. Reachable through `createLogRedactor`, `redactingSink`, `createLogger(ns, repo, env, { sink?, redaction? })` (the options form always redacts) and `createApiApp({ logger: { redaction } })`. Strict cannot be combined with `maxDepth`/`maxEntries`, and an unknown mode throws. The default mode is unchanged.
- **contracts / http**: a file's `mediaTypes` may name a family (`image/*`, `video/*`, `audio/*`, `text/*`). Magic-byte sniffing stays under a wildcard, a type outside the family is `415`, and a bare `*/*` (or any other family) throws at definition time. A wildcard never admits active content: a declared `image/svg+xml`, `text/html`, `text/javascript`, `text/ecmascript`, `text/xml`, `text/xsl`, `application/xhtml+xml` or any `+xml` type (`ACTIVE_CONTENT_MEDIA_TYPES`), or bytes that sniff as SVG/HTML/XML, is `415`; such a type is accepted only when listed exactly.
- **contracts / http / web**: `files: { x: { pattern: 'files[n]', maxCount, maxBytes, maxTotalBytes?, mediaTypes } }` accepts `files[0]` to `files[maxCount - 1]` (decimal, no leading zero, each once) as a `File[]`, with a count cap, a per-file cap and a total cap, and unknown parts still `400`. `body: { kind: 'json-or-multipart', json, multipart: { jsonField, files } }` takes `application/json` or `multipart/form-data` (the JSON in `jsonField`, e.g. `payload_json`), validates both with the one `json` schema, and hands the handler `{ json, files }`. The content-type guard admits exactly those two types on the route, OpenAPI documents both, and the web client sends `FormData` as is and anything else as JSON.
- **http**: `hardening.contentType.allowByPath: [{ match, allow }]` accepts exactly the listed (concrete, wildcard-free) media types on a matching path instead of the global list, so a non-JSON endpoint such as git smart-HTTP is guarded rather than excluded. A registered multipart contract route wins over a rule; `exclude` keeps working, but `allowByPath` is the recommended form.
- **runtime**: `AbstractEntrypointWorker.cronInstanceName(tick)` chooses the cron Durable Object instance per schedule without overriding `onScheduled` (e.g. `` `cron:${tick.cron}` ``). The default stays `'global'`. The name must be 1 to 128 printable ASCII characters (`assertCronInstanceName`); anything else is reported and nothing is dispatched.
- **errors / web**: `UpgradeRequiredError` (426, type `UpgradeRequired`, `UPGRADE_REQUIRED`, exposed message). `@rexezuge/web` decodes it by type and by status.
