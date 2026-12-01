# @rexezuge/runtime

DI container, configuration, worker bases, the standard cron Durable Object, pruning and queue→workflow dispatch, logger, and KV cache for Cloudflare Workers.

One dependency, `@rexezuge/shared` (the pure log redaction core), plus one platform import that is type-only, resolved through each consumer's generated wrangler types.

```bash
pnpm add @rexezuge/runtime
```

---

## 1. DI — `Container` / `Token` / `RequestScope`

Minimal by design: factory + singleton scopes, branded tokens for inference, nothing else.

```ts
import { Container, type Token } from '@rexezuge/runtime';

interface Mailer {
  send(to: string): Promise<void>;
}
const MailerToken: Token<Mailer> = 'Mailer';

const root = new Container().bindValue(MailerToken, new SmtpMailer());
const mailer = root.get(MailerToken); // Mailer, no explicit generic needed
```

Composition roots wire implementations once; request handlers resolve via `asScopedContext` / `getRequestScope` rather than passing a container through business logic.

## 2. Config — `AppConfiguration` / `EnvParser`

Consumers subclass `AppConfiguration` and compose their own typed sections (limits, auth, replication), each reading env once through `EnvParser`:

```ts
import { AppConfiguration, EnvParser } from '@rexezuge/runtime';

class MyConfig extends AppConfiguration {
  public getPageSize(): number {
    return EnvParser.positiveInt(this.raw(), 'PAGE_SIZE', '50');
  }
}

const config = MyConfig.fromEnv(env);
for (const warning of config.validate()) console.warn(warning); // warnings, never throws
```

`getSiteUrl()` strips trailing slashes so callers can concatenate paths. `validate()` returns startup warnings (e.g. `DEMO_MODE` in production) instead of throwing a 500 on a request path.

## 3. Worker bases

| Base                          | Extends for                                                   |
| ----------------------------- | ------------------------------------------------------------- |
| `AbstractEntrypointWorker`    | HTTP + cron entrypoints (`onRequest`, optional `onScheduled`) |
| `AbstractDurableObjectWorker` | Durable Object workers                                        |
| `AbstractQueueWorker`         | Queue consumers                                               |
| `AbstractWorkflowWorker`      | Workflows                                                     |

`fetch()` / `scheduled()` log-and-contain: an unhandled throw is a 500 response or a logged cron failure, never a platform crash. There is deliberately no `/__scheduled` HTTP branch — cron runs through the wrangler `triggers.crons` binding. The structural `WorkerExecutionContext` / `WorkerScheduledController` types mean this package typechecks without `@cloudflare/workers-types`.

`AbstractQueueWorker` and `AbstractWorkflowWorker` use the platform's own `MessageBatch` / `WorkflowEntrypoint` types rather than structural stand-ins, so a handler gets `batch.queue`, `message.ack()` / `retry()`, `this.env` and three-argument `step.do(name, { retries, timeout }, fn)` without a cast. Pass your platform batch as the type parameter:

```ts
class DispatcherWorker extends AbstractQueueWorker<MessageBatch<EmailQueueMessage>> {
  protected async onQueue(batch: MessageBatch<EmailQueueMessage>): Promise<void> {
    for (const message of batch.messages) message.ack();
  }
}
```

**The error log is redacted by default.** Every base's catch reports through a `reportUnhandled(message, error)` hook. The default logs the static message (a literal from `BASE_WORKER_MESSAGES`) plus `{ errorName, errorCode? }`: the class name and, when the value carries a short `type` or `code`, that identifier. It never logs the message, the stack or the value, because a D1 message names tables and an upstream error can carry a token. An app that ships to a log sink it controls overrides the hook and receives the raw value there, owning what reaches the sink:

```ts
class TokenRefresher extends AbstractDurableObjectWorker<Env> {
  protected override reportUnhandled(message: string, error: unknown): void {
    controlledSink.error(message, error); // the open side: you decided what this sink may hold
  }
}
```

## 4. Cron — `CronTasksDurableObject` and `dispatchCronToDurableObject`

The family's one cron pattern: `scheduled()` → `CronTasksDurableObject` → `TaskRegistry`.

```ts
// apps/api — the entry worker. `onScheduled` is optional since 1.10: naming the
// binding is enough; the default forwards each tick to idFromName('global').
class ApiWorker extends AbstractEntrypointWorker {
  protected onRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return this.app.fetch(request, env, ctx);
  }
  protected override cronTasksNamespace(env: Env) {
    return env.CRON_TASKS;
  }
}

// apps/background — the Durable Object.
class CronTasks extends CronTasksDurableObject<Env> {
  protected createRegistry(env: Env, run: CronRunContext): TaskRegistry {
    return new TaskRegistry().register(1, new TokenRefreshTask()).register(2, new RunPruningTask());
  }
}
```

The contract is owned by the base (`fetch` / `onRequest` are `@final` and refused at construction if redeclared):
`POST /run` with `{ cron, scheduledTime }` → 200 `completed` / 202 `already_running` / 500 `failed`; other methods 405, other paths 404.
The in-flight guard **expires** after `maxRunAgeMs()` (default `DEFAULT_MAX_RUN_AGE_MS`, 15 min) with an identity-safe `finally`, so a hung task cannot freeze the cron.
Phases run in ascending order under `allSettled`; a failure does not stop later phases, and the run rejects with a `CronRunError` (count-only message, causes on `.failures`).

**One instance per schedule.** The default instance is `'global'`: one object serialises every schedule. Override the `cronInstanceName(tick)` hook of `AbstractEntrypointWorker` (no `onScheduled` override needed) to choose the instance by tick:

```ts
protected override cronInstanceName(tick: CronRunRequestBody): string {
  return `cron:${tick.cron}`; // one object, and one already_running guard, per schedule
}
```

The name must be 1 to 128 printable ASCII characters (`assertCronInstanceName`, `MAX_CRON_INSTANCE_NAME_LENGTH`). Anything else is refused: the base reports it through `reportUnhandled` and dispatches nothing, and `dispatchCronToDurableObject({ instanceName })` answers `{ outcome: 'failed', httpStatus: null }`.

A worker that schedules by hand calls `ctx.waitUntil(dispatchCronToDurableObject(env.CRON_TASKS, controller))` — it never rejects and returns `{ outcome, httpStatus }`.

## 5. `AbstractPruningTask`

Retention pruning through a DAO port (`PruningTarget.deleteOlderThan(cutoff, limit)`), batched (500 × 20 by default) and budget-aware:

```ts
class RunPruningTask extends AbstractPruningTask<Env> {
  protected getTaskType() {
    return 'prune_task_runs';
  }
  protected retentionDays(env: Env) {
    return Number(env.TASK_RUN_RETENTION_DAYS ?? 30);
  }
  protected createTarget(env: Env) {
    return new BackgroundTaskRunDAO(env.DB);
  } // @rexezuge/d1
  protected override budget() {
    return this.meter;
  } // optional: a SubrequestMeter
}
```

The cutoff defaults to unix seconds (`cutoffFor` to change it). An invalid retention (`NaN`, ≤ 0) fails the run instead of deleting; `null` records a disabled run.
The summary's `details` say why the loop stopped: `drained`, `batch_cap`, `budget` or `disabled`.

## 6. `EmailEventsDispatcher`

Queue → Workflow fan-out (`onQueue` is `@final`): deterministic instance ids (`emw_` + sha256 of `queue:messageId`), one `createBatch`, then a per-message fallback that acks duplicates and retries everything else. Nothing caught is logged.

```ts
class EmailEventsDispatcherWorker extends EmailEventsDispatcher<EmailQueueMessage> {
  protected workflowFor(env: Env) {
    return env.EMAIL_PROCESSING_WORKFLOW;
  }
}
```

## Extending

Strict and flexible halves, per [`docs/design-charter.md`](../../docs/design-charter.md):

| Class                    | Owned by the kit (`@final`)                                                                  | Your hooks                                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `CronTasksDurableObject` | `fetch`, `onRequest`, expiry, phase order, envelope                                          | `createRegistry`, `onRunStart` / `onRunComplete` / `onRunError`, `maxRunAgeMs`, `now`, `logger`                                      |
| `AbstractPruningTask`    | `handle`, `handleScheduledTask`, the batch loop                                              | `retentionDays`, `createTarget`, `batchSize`, `maxBatches`, `budget`, `now`, `cutoffFor`                                             |
| `EmailEventsDispatcher`  | `queue`, `onQueue`, ack/retry policy                                                         | `workflowFor`, `paramsFor`, `instanceIdPrefix`, `isDuplicateInstanceError`, `logger`                                                 |
| `AbstractScheduledTask`  | `handle` (run bookkeeping)                                                                   | `handleScheduledTask`, `getTaskType`, `createRunRecorder(env)`, `beginInvocation(env)`, `describeFailure`, `swallowErrors`, `logger` |
| Worker bases             | `fetch` / `scheduled` / `queue` / `run` (refused at construction when redeclared, since 2.0) | `onRequest` / `onScheduled` / `cronTasksNamespace` / `cronInstanceName` / `onQueue` / `onWorkflow`, `reportUnhandled`                |

## 7. Logger and KV cache

```ts
import { createLogger, KvCache } from '@rexezuge/runtime';

const logger = createLogger('Sync', 'my-repo', env); // level from env.LOG_LEVEL ?? process.env, defaults to info
logger.info('starting sync');
logger.error('upstream failed', { authorization: 'Bearer abc', status: 502 }); // logs { authorization: '[REDACTED]', status: 502 }

const cache = new KvCache(env.CACHE); // fail-soft: reads null, writes false, D1/DO stay authoritative
await cache.putText('session', 'sess:abc', 'payload', { ttlSeconds: 300 });
```

**Logs are redacted by default, in every form and on every default port.** The options form (`{ sink?, redaction? }`) reads `LOG_LEVEL` from `env` exactly like the bare-sink form (default `info`, unknown values `info`). `AbstractScheduledTask`'s default `logger()`, the worker bases' default `reportUnhandled` and `EmailEventsDispatcher`'s default `logger()` / `reportUnhandled` go through the same default redactor; override a port only to be stricter. `AbstractScheduledTask`'s default `logger()` is also floored at `LOG_LEVEL` (from the run's `env`, like the HTTP request logger): `LOG_LEVEL=error` drops its `warn` lines.

**Logs are redacted by default.** `createLogger`'s default sink is `redactingSink(consoleSink)`, built on `createLogRedactor` from `@rexezuge/shared` (also what `@rexezuge/http`'s default request logger uses). It redacts by key and by value, never throws and never mutates what you logged:

- **Keys** (case-insensitive substring, at any depth, in plain objects, arrays, `Error` properties, `Headers` and `Map`): `authorization`, `cookie` (so `set-cookie`), `password`, `secret`, `token`, `api-key`, `access-key`, `private-key`, `session`, `credential`, `signature`. The value under a match is replaced whole with `[REDACTED]`. Over-redaction is deliberate (a field named `tokens` goes too); a leaked secret cannot be taken back.
- **Value patterns** inside any string, including `Error` messages and stacks: `Bearer <x>` / `Basic <x>`, JWTs, AWS access key ids (`AKIA` / `ASIA`), `sk-` / `sk-ant-` API keys and `token=...` style pairs.
- **Limits**: depth 6, 100 entries per container, 8192 characters per string, 1000 nodes per call, cycles cut as `[Circular]`. Anything that cannot be walked becomes `[unloggable]`.

Extend it, never weaken it: options add key names and patterns and can only lower the limits.

```ts
import { consoleSink, createLogger, redactingSink } from '@rexezuge/runtime';

const sink = redactingSink(consoleSink, { keys: ['ticket', /^pin$/i], patterns: [/TCK-\d+/] });
const logger = createLogger('Sync', 'my-repo', env, sink);
```

**Strict mode for repos that relay user content.** `createLogger('Relay', 'my-repo', env, { redaction: { mode: 'strict' } })` (or `redactingSink(inner, { mode: 'strict' })`) is an allowlist: every non-primitive argument becomes `'[redacted object]'`, an `Error` becomes `[Name]`, and strings, the message included, still go through key/pattern redaction. The options form (`{ sink?, redaction? }`) always redacts, so a custom `sink` there only sees redacted arguments; strict cannot be combined with `maxDepth`/`maxEntries`.

**Structured JSON lines for Workers Logs.** `createJsonSink({ write?, redaction?, now? })` is a `LogSink` that writes one JSON object per line, `{ level, message, timestamp, scope?, fields? }`: `message` is the first string argument, `fields` merges the plain-object arguments (anything else lands in `fields.args`), and `scope` is the logger's `[repo] [namespace]` prefix. Every value is redacted before it is serialised (default or strict mode; redaction cannot be switched off in this sink), and it never throws.

```ts
const logger = createLogger('Sessions', 'my-repo', env, { sink: createJsonSink(), redaction: { mode: 'strict' } });
logger.warn('socket closed', 1006); // {"level":"warn","message":"socket closed","timestamp":"…","scope":"[my-repo] [Sessions]","fields":{"args":[1006]}}
```

`consoleSink` is the raw, unredacted sink and stays exported only as an explicit opt-out (and as the thing `redactingSink` wraps). Passing it to `createLogger` sends tokens, cookies and credentials that reach a log call straight to the log tail; only do so behind your own redaction.

`KV_DOMAINS` / `buildKvKey` / `clampTtl` keep every repo's key shapes and TTL ceilings identical.

The logger's installed level and the KV circuit breaker are module-global. Suites
reset them with the test seams from the `/testing` subpath:

```ts
import { resetBreakerForTests, resetLogLevelForTests } from '@rexezuge/runtime/testing';
```

They are not on the root barrel (removed in 2.0; see [the migration guide](../../docs/migrations/2.0.md)).

---

## Verifying this package

```bash
pnpm --filter @rexezuge/runtime exec tsc -p tsconfig.json
pnpm --filter @rexezuge/runtime typecheck
pnpm --filter @rexezuge/runtime test
```
