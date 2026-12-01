import { dispatchCronToDurableObject } from '../cron/dispatchCronToDurableObject.ts';
import type { DurableObjectNamespaceLike } from '../cron/dispatchCronToDurableObject.ts';
import { assertCronInstanceName, CRON_TASKS_INSTANCE_NAME } from '../cron/cronContract.ts';
import type { CronRunRequestBody } from '../cron/cronContract.ts';
import { BASE_WORKER_MESSAGES, reportRedacted } from './baseWorkerError.ts';
import { assertFinalMembers } from './finalMembers.ts';

/**
 * Minimal Workers-compatible context types so backend-runtime typechecks
 * without @cloudflare/workers-types. Apps pass the real ExecutionContext /
 * ScheduledController which satisfy these structurally.
 *
 * Converged verbatim from `backend-runtime/src/base/AbstractEntrypointWorker.ts`
 * (identical in all nine repos).
 */
interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface WorkerScheduledController {
  cron: string;
  scheduledTime: number;
  noRetry(): void;
}

abstract class AbstractEntrypointWorker {
  public constructor() {
    assertFinalMembers(this, AbstractEntrypointWorker, ['fetch', 'scheduled']);
  }

  /**
   * The HTTP request path.
   *
   * There is deliberately no `/__scheduled` branch here. It used to run before
   * `onRequest`, which made `GET /__scheduled` an unauthenticated, un-rated
   * trigger for the scheduled work: it bypassed the app's security headers, its
   * request scope, and its rate limits, and any caller could fire the cron
   * Durable Object on demand. `noRetry` was a `(): void => undefined` stub, so
   * the retry semantics were lost too.
   *
   * Nothing needed it — `scheduled()` is wired through the platform by the
   * `triggers.crons` entry in the wrangler config, which is how the cron
   * actually runs.
   *
   * @final Owns the error envelope; extend through {@link onRequest}. A
   * subclass that redeclares it is refused at construction (`TypeError`).
   */
  public async fetch(request: Request, env: Env, ctx: WorkerExecutionContext): Promise<Response> {
    try {
      return await this.onRequest(request, env, ctx);
    } catch (err: unknown) {
      this.reportUnhandled(BASE_WORKER_MESSAGES.fetch, err);
      return new Response('Internal Error', { status: 500 });
    }
  }

  /**
   * The cron entry.
   *
   * @final Owns the error containment; extend through {@link onScheduled} or,
   * for the family's standard cron, {@link cronTasksNamespace}. A subclass that redeclares
   * it is refused at construction (`TypeError`).
   */
  public async scheduled(event: WorkerScheduledController, env: Env, ctx: WorkerExecutionContext): Promise<void> {
    try {
      await this.onScheduled(event, env, ctx);
    } catch (err: unknown) {
      this.reportUnhandled(BASE_WORKER_MESSAGES.scheduled, err);
    }
  }

  /**
   * The sink for an unhandled rejection at this base's boundaries.
   *
   * Redacted by default (charter: static message, never a caught value): the default logs the
   * static message plus `errorName` and, when the value carries a short `type` or `code`, `errorCode`,
   * and never the message or stack, which can carry a token. This is the open side: an app that ships
   * to a log sink it controls overrides this to receive the raw `error`, and owns what reaches it.
   */
  protected reportUnhandled(message: string, error: unknown): void {
    reportRedacted(message, error);
  }

  protected abstract onRequest(request: Request, env: Env, ctx: WorkerExecutionContext): Promise<Response>;

  /**
   * The cron work. Optional since 1.10.
   *
   * The default implements the family pattern — `scheduled → CronTasksDurableObject
   * → TaskRegistry`: when {@link cronTasksNamespace} names a binding, the tick is
   * forwarded to its `idFromName(cronInstanceName(event))` instance (`'global'` by default) inside `ctx.waitUntil`;
   * otherwise it is a no-op, which is right for a worker with no cron trigger.
   * Overriding it keeps working exactly as before.
   */
  protected onScheduled(event: WorkerScheduledController, env: Env, ctx: WorkerExecutionContext): Promise<void> {
    const namespace = this.cronTasksNamespace(env);
    if (namespace !== null) {
      const tick = { cron: event.cron, scheduledTime: event.scheduledTime };
      // Validated here, so a bad name throws into `scheduled()`'s containment and is reported, not dispatched.
      const instanceName = assertCronInstanceName(this.cronInstanceName(tick));
      ctx.waitUntil(dispatchCronToDurableObject(namespace, tick, { instanceName }));
    }
    return Promise.resolve();
  }

  /**
   * The cron Durable Object binding the default {@link onScheduled} forwards
   * to, or `null` (the default) for none. Typically `return env.CRON_TASKS`.
   */
  protected cronTasksNamespace(_env: Env): DurableObjectNamespaceLike | null {
    return null;
  }

  /**
   * The Durable Object instance a tick is forwarded to. The default is `'global'` (`CRON_TASKS_INSTANCE_NAME`): one
   * object serialises every schedule. Return `` `cron:${tick.cron}` `` for one instance per schedule, so two
   * schedules no longer share the `already_running` guard. The name must be 1 to 128 printable ASCII characters;
   * anything else is refused (reported through {@link reportUnhandled}, nothing dispatched).
   */
  protected cronInstanceName(_tick: CronRunRequestBody): string {
    return CRON_TASKS_INSTANCE_NAME;
  }
}

export { AbstractEntrypointWorker };
export type { WorkerExecutionContext, WorkerScheduledController };
