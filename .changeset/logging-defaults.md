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

Logging defaults: every default logging path is redacted, and the default request logger honours `LOG_LEVEL`

- **runtime (fix)**: `AbstractScheduledTask`'s default `logger()` (the `TaskLogger`) wrote straight to `console.warn`/`console.error`. It now goes through the shared default redactor (`createLogRedactor`), the same rules as `createLogger`'s default sink. The worker bases' default `reportUnhandled` (static message plus `{ errorName, errorCode? }`) and `EmailEventsDispatcher`'s `reportUnhandled` are routed the same way. Consumers may only make this stricter, by overriding the port.
- **runtime**: `createLogger`'s options form (`{ sink?, redaction? }`) already honoured `env.LOG_LEVEL` (default `info`, unknown values `info`) like the bare-sink form; this is now covered by tests for both forms and strict mode.
- **http (fix)**: the default request logger, including `createApiApp({ logger: { redaction } })`, now floors at `LOG_LEVEL` read from the request `env` (then `process.env`, default `info`, unknown values `info`), as `createLogger` does. The app is built once without `env`, so the level is read per emit. The default logger therefore no longer emits `debug` unless `LOG_LEVEL=debug`. The `ACCESS` binding rejection debug line is redacted too.
