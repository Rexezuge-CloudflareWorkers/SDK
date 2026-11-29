---
'@rexezuge/runtime': minor
'@rexezuge/d1': minor
'@rexezuge/identity': minor
---

Platform kernel (RFC 0001, Phase 2): the cron, pruning, run-record, encryption and bookmark code the family carried in 4–9 copies.

**`@rexezuge/runtime`**

- `CronTasksDurableObject<Env>`: the standard cron Durable Object. It owns the `POST /run` contract:
  - 200 `completed`, 202 `already_running`, 500 `failed`, 405, 404
  - run-age expiry (default `DEFAULT_MAX_RUN_AGE_MS`, 15 min) with an identity-safe `finally`
  - phase-ordered `allSettled` over a `TaskRegistry`

  Subclasses implement `createRegistry(env, run)` and may override `onRunStart` / `onRunComplete` / `onRunError` / `maxRunAgeMs` / `now` / `logger`.

- `dispatchCronToDurableObject(namespace, controller, options?)`: the entry-worker half. It never rejects.
- `AbstractEntrypointWorker.onScheduled` is now optional. The default is a no-op. When `cronTasksNamespace(env)` returns a binding, the default forwards the tick to the cron Durable Object. Existing overrides are unaffected.
- `AbstractPruningTask`: retention pruning through a `PruningTarget` port (`deleteOlderThan(cutoff, limit)`). Batched, capped, budget-aware, and it validates retention.
- `EmailEventsDispatcher<TBody>`: queue → workflow fan-out with deterministic instance ids, a `createBatch` call with a per-message fallback, and ack-on-duplicate.
- The new bases refuse a subclass that overrides their `@final` entry points (`assertFinalMembers`). The 1.x bases document `@final`.

**`@rexezuge/d1`**

- `EncryptedDAO`: the key is an injected port (one key or a rotation list). It provides `seal` / `open` (fail-closed) / `sealJson` / `openJson`, and `masterKey`.
- `BackgroundTaskRunDAO`: structurally a runtime `TaskRunRecorder` and `PruningTarget`. Ships with `BACKGROUND_TASK_RUNS_SCHEMA` / `_MIGRATION` / `_ADD_APPLICATION_ID`.
- `BaseDAO#findRowById` and `BaseDAO#deleteRowsOlderThan`: metered instance helpers.
- D1 Sessions bookmarks: `D1_BOOKMARK_HEADER`, `readBookmark`, `openSession`, `withBookmark`.

**`@rexezuge/identity`**

- `UserDAO` takes an optional `SubrequestMeter`.
- `UserIdentityService` forwards `deps.meter` to its default DAOs.
- `IDENTITY_MIGRATIONS` is the canonical migrations export. `IDENTITY_MIGRATION_SQL` is `@deprecated` and will be removed in 2.0.
