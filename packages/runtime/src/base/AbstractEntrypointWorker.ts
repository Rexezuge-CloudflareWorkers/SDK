import { dispatchCronToDurableObject } from '../cron/dispatchCronToDurableObject.ts';
import type { DurableObjectNamespaceLike } from '../cron/dispatchCronToDurableObject.ts';
import { BASE_WORKER_MESSAGES, reportRedacted } from './baseWorkerError.ts';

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
   * subclass override is not refused at runtime (that would break 1.x
   * consumers) but is outside the contract — see `docs/design-charter.md`.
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
   * for the family's standard cron, {@link cronTasksNamespace}.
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
   * forwarded to its `idFromName('global')` instance inside `ctx.waitUntil`;
   * otherwise it is a no-op, which is right for a worker with no cron trigger.
   * Overriding it keeps working exactly as before.
   */
  protected onScheduled(event: WorkerScheduledController, env: Env, ctx: WorkerExecutionContext): Promise<void> {
    const namespace = this.cronTasksNamespace(env);
    if (namespace !== null) {
      ctx.waitUntil(dispatchCronToDurableObject(namespace, { cron: event.cron, scheduledTime: event.scheduledTime }));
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
}

export { AbstractEntrypointWorker };
export type { WorkerExecutionContext, WorkerScheduledController };
