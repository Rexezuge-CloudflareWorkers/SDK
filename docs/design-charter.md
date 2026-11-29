# Design Charter

> The SDK should be flexible on one side so clients can extend it with their own features, but strict on the other side so the best design and family pattern is strictly preserved.

Every public API in `@rexezuge/*` has two halves. The **closed** half is the lifecycle and its invariants. The kit owns it, and a consumer cannot opt out of it. The **open** half is the set of extension points. They are typed, documented, and defaulted, so a consumer adds features without copying the closed half.

## Principles

1. **The kit owns the lifecycle.** Public entry methods (`fetch`, `scheduled`, `queue`, `run`, `handle`) are implemented by a base class. They are `@final`: they orchestrate, and subclasses plug in through `protected` hooks.
2. **Invariants are not options.** The following are always on, and no flag switches them off:
   - the error envelope
   - log redaction (static messages, never a caught value)
   - run bookkeeping
   - run-age expiry
   - subrequest metering
   - fail-closed decryption
   - identifier allow-listing
3. **Extension goes through one of five doors:**
   - typed `protected` hooks with documented defaults
   - options objects
   - registries (`TaskRegistry.register`)
   - injected ports (`Clock`, `IdGenerator`, `Logger`, `SubrequestMeter`, `TaskRunRecorder`, `PruningTarget`, key ports)
   - generic type parameters (`Env`, row types)
4. **Ports are structural.** A port is the smallest interface the kit calls. It is declared where it is consumed, and other packages match it structurally rather than importing it. For example, `d1`'s `BackgroundTaskRunDAO` satisfies `runtime`'s `TaskRunRecorder` without `d1` depending on `runtime`. This keeps the dependency direction one-way: `errors`/`shared`/`i18n` → `contracts`/`d1`/`runtime` → `identity` → `http` → `web`.
5. **Safe by default, loud on misuse.** A default never leaks, deletes, or skips silently. A bad retention, an empty key list, or an overridden `@final` entry fails at the first call or at construction.
6. **Additive in a minor, removal in a major.** A replaced export is first marked `@deprecated`, with the release that removes it named. A rename also ships a codemod row.

## How `@final` is enforced

TypeScript has no `final` modifier, so the kit enforces it in two steps:

- **New bases** (`CronTasksDurableObject`, `AbstractPruningTask`, `EmailEventsDispatcher`, and `http`'s `FamilyRoute`) call `assertFinalMembers` (runtime's, or the identical copy in `shared` for bases outside runtime) in their constructor. A subclass that redeclares an owned member throws a `TypeError` at construction, which means every environment fails it, including the test suite.
- **1.x bases** (`AbstractEntrypointWorker`, `AbstractDurableObjectWorker`, `AbstractQueueWorker`, `AbstractWorkflowWorker`, `AbstractScheduledTask.handle`) carry `@final` in their TSDoc. They do not refuse an override yet, because some consumers still override their entries. Runtime enforcement on these bases lands in 2.0.

## Open/closed per package

| Package     | Closed (owned by the SDK)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Open (yours)                                                                                                                                                                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `errors`    | The catalog, the JSON error envelope, retry markers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Your own `ServiceError` subclasses with catalog codes                                                                                                                                                                                                                                                         |
| `shared`    | Pure algorithms (cursor codec, SSRF policy, PKCE, the meter's arithmetic)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | The `Clock` and `IdGenerator` implementations you inject                                                                                                                                                                                                                                                      |
| `runtime`   | Base entry points and their error containment; the cron `/run` contract (404/405/202/200/500), run-age expiry with an identity-safe `finally`, phase order; task run bookkeeping; pruning's batch loop and retention validation; queue→workflow id derivation and ack/retry policy                                                                                                                                                                                                                                                                                                                                                                                                                          | `onRequest`/`onScheduled`/`cronTasksNamespace`/`onQueue`/`onWorkflow`; `createRegistry`, the `onRun*` hooks, `maxRunAgeMs`; `retentionDays`/`createTarget`/`batchSize`/`budget`; `workflowFor`/`paramsFor`; `Logger` and `reportUnhandled` sinks                                                              |
| `d1`        | Retry schedule, error classification, per-statement metering, identifier allow-listing, AES-GCM envelope and fail-closed `open`, task-run status derivation, the `running`-row retention, the `x-d1-bookmark` header                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Your SQL in `BaseDAO` subclasses, `billedRowsForTable`, the key port of `EncryptedDAO`, ownership-scoped queries on `BackgroundTaskRunDAO`, which requests get a session                                                                                                                                      |
| `identity`  | Resolution order, verified-only login, the frozen anchor, case normalisation, the canonical schema                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | DAO factories (`UserIdentityDeps`), the meter, your own tables' backfill                                                                                                                                                                                                                                      |
| `http`      | Security headers (`no-store` on every response of a sensitive path, including the limiter's 429 and the error envelope), log redaction (a 5xx log line is a static message plus `type`, `status`, `requestId`, `method`, route pattern, `errorName`, `errorCode`; never a caught value, message or stack), the error mapper and envelope, the Access verification (including `email_verified`), rate-limit accounting, `createApiApp`'s slot order (request id → headers → CORS → hardening → bookmarks → ip limits → auth → identity limits), the origin guard on `/user/*`, the CSP (strict everywhere, Swagger UI's directory on `/docs` only), `FamilyRoute.handle()` (validate → handle → shape → map) | Routes (`routes(app)`, `FamilyRoute.handleRequest`), `sensitivePaths` (`string                                                                                                                                                                                                                                | RegExp | predicate`), `errors.reportUnhandled`(the raw error of a 5xx, for an app that ships to a log sink it controls),`beforeAuth`/`afterAuth`hooks, auth surfaces and the`apiKeyAuth`verify port,`resolveUserId`, rate-limit rules and the native binding, the bookmark and logger ports, trusted origins, body/content-type limits (a ceiling per path, narrow `exclude`matchers on the content-type and origin guards, logged at startup),`rateLimits[].exclude`, raw Hono routes for custom verbs (`routes(app, { hono })`), header options, `errorMapping` dialects |
| `contracts` | Definition-time validation (path syntax, `:param` ↔ `params` keys, no `GET` body, 400–599 statuses), frozen and branded endpoints, the implied 400/401/403/500 errors, unique method + path per contract; in the adapters: the derived chanfana schema, fail-closed `401` for an authenticated endpoint with no auth middleware, a complete handler map, `ServiceError`-only client failures                                                                                                                                                                                                                                                                                                                | Your zod schemas, `summary`/`description`/`tags`, the auth surface, extra error statuses and wording, `response: null`, composed contracts, `schemaFromEndpoint` for a hand-written route, the client transport (`fetchFn`/`apiClient`), `validateResponses`                                                  |
| `web`       | Component behaviour and accessibility, `useCurrentUser`'s failure-is-`error` (never sign-out) contract, the error decoding, tag resolution, bookmark ordering (newest wins, only echo what the server sent), the data hooks' abort and stale-response guards, a catalogue for every offered language                                                                                                                                                                                                                                                                                                                                                                                                        | Labels (always props, never `useTranslation`), icons and glyphs (`loadingIcon`, `icon`), styling tokens (`styles.css` defaults you override), `configureClassMerge`, the `LanguageRuntime`/`persist` ports, `createSpaI18n` resources/loaders/instance/options, `BookmarkStore`, contract-client transport    |
| `tooling`   | Lint rules and their reasons, the **strict lint rules** (no `console` outside the browser, no `hono`/`chanfana`/`jose`/`uuid` outside their layer, no hand-built error envelope: per-file waivers only), the strict lint rules and `rexezuge/todo-format` (`TODO(<scope>): <text>`; a bare `TODO`/`FIXME` is an error), the manifest schema (closed keys; god-file limits only lowered), the gate scripts' thresholds, workflow templates, Dependabot auto-merge scope (patch and minor of `kit`, `toolchain`, `cloudflare`, never a major)                                                                                                                                                                 | The `.rexezuge.jsonc` **`extensions`** namespace, `layers` / `features` / `quality.coverage`, `features.kv` / `features.web.buildScript` / `features.web.pagesProject`, `projectDirs`, `extraLayers`, `httpDirs`, later config blocks and per-file `eslint-disable` waivers, the allowlists, per-repo options |
| `testing`   | Dev-only: the superset `cloudflare:workers` mock (one definition for every repo), the Access token shape and signature `forgeAccessJwt` forges (real RS256, real JWKS fetch), the `Clock`/`IdGenerator` ports it re-exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | The D1 answer rules (`when(matcher, { rows, first, changes, error, throws })`), the KV clock, the app `env` and headers, claim overrides on a forged token, `FetchableApp` for any `{ fetch }`                                                                                                                |

## Examples

**Cron:** the hook decides _what_ runs, and the base decides _how_.

```ts
class CronTasks extends CronTasksDurableObject<Env> {
  protected createRegistry(env: Env, run: CronRunContext): TaskRegistry {
    return new TaskRegistry().register(1, new RefreshTask()).register(2, new PruneRunsTask());
  }
  protected override async onRunStart(run: CronRunContext): Promise<void> {
    await this.env.COLLECTION_WORKFLOW.create({ params: run }); // a feature, added through a hook
  }
  // protected override onRequest() {...} — refused at construction: the /run contract is the kit's.
}
```

**Pruning:** the DAO port and the numbers are yours, and the loop and its safety checks are the kit's.

```ts
class PruneRunsTask extends AbstractPruningTask<Env> {
  protected retentionDays(env: Env) {
    return Number(env.RUN_RETENTION_DAYS ?? 30); // NaN / ≤ 0 fails the run instead of deleting
  }
  protected createTarget(env: Env) {
    return new BackgroundTaskRunDAO(env.DB); // a structural PruningTarget
  }
}
```

**Encryption:** the key comes in through a port, and the cipher is the kit's.

```ts
new ConnectedApplicationDAO(env.DB, [env.MASTER_KEY, env.PREVIOUS_MASTER_KEY], meter);
```

## Checklist for a new SDK API

- [ ] Which members are closed? Implement them in the base, mark them `@final`, and (new bases) call `assertFinalMembers`.
- [ ] Is every extension point a `protected` hook with a default, an option, a registry, a port, or a type parameter?
- [ ] Are ports structural and declared by their consumer, and does the dependency direction still hold (`extraLayers` in `eslint.config.mjs`)?
- [ ] Is the default safe (no caught value logged, nothing deleted or skipped on bad input)?
- [ ] Does it follow the null/undefined rule (`T | null` for absent, `arg?: T` for not supplied)?
- [ ] Does the package README have an **Extending** section, and is a codemod row added where a consumer symbol maps 1:1?
