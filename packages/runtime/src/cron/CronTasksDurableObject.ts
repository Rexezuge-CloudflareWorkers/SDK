import type { DurableObject } from 'cloudflare:workers';
import { AbstractDurableObjectWorker } from '../base/AbstractDurableObjectWorker.ts';
import { assertFinalMembers } from '../base/finalMembers.ts';
import { createLogger } from '../logger.ts';
import type { Logger } from '../logger.ts';
import type {
  AbstractScheduledTask,
  ExecutionContextLike,
  ScheduledControllerLike,
  ScheduledTaskEnv,
  TaskRegistry,
} from '../scheduled/index.ts';
import { CRON_TASKS_RUN_PATH, DEFAULT_MAX_RUN_AGE_MS } from './cronContract.ts';
import type { CronRunContext, CronRunStatus } from './cronContract.ts';

/**
 * The aggregate a run rejects with when one or more tasks failed.
 *
 * The message is a count, never the tasks' own messages: a task failure can
 * carry provider text (a token, a signed URL), and this error reaches a log
 * line. The causes are kept on `failures` for a hook that knows how to redact.
 */
class CronRunError extends Error {
  public constructor(public readonly failures: readonly unknown[]) {
    super(`${failures.length} scheduled task(s) failed`);
    this.name = 'CronRunError';
  }
}

interface ActiveRun {
  readonly promise: Promise<void>;
  readonly startedAt: number;
}

/**
 * The family's cron Durable Object.
 *
 * Converged from `apps/background/src/CronTasksWorker.ts` in AWS-AccessBridge
 * (the one with `MAX_RUN_AGE_MS`), Mail-Meow, Mail-Bee, Mail-Otter,
 * CalDAV-Bridge and ChordDHT-Tracker. The entry worker's `scheduled()` posts
 * `{ cron, scheduledTime }` to `POST /run` on the single `idFromName('global')`
 * instance (see `dispatchCronToDurableObject`), and this object serialises the
 * runs.
 *
 * ## The contract (strict — owned here)
 *
 * | Request                         | Response                                    |
 * | ------------------------------- | ------------------------------------------- |
 * | any path but `/run`             | 404 `{ error: 'Not Found' }`                |
 * | `/run`, not `POST`              | 405 `{ error: 'Method Not Allowed' }`       |
 * | `POST /run` while a run is live | 202 `{ status: 'already_running' }`         |
 * | `POST /run`, every task settled | 200 `{ status: 'completed' }`               |
 * | `POST /run`, any task rejected  | 500 `{ status: 'failed' }`                  |
 *
 * The in-flight guard **expires** after {@link maxRunAgeMs}: the guard is
 * in-memory, so a task whose upstream call never settles would otherwise make
 * every later tick answer 202 until eviction — the cron that appears to run and
 * never does. An expired run is abandoned, not cancelled (nothing can cancel a
 * hung await), and its `finally` compares identity so a late settle cannot
 * clear the guard of the run that replaced it.
 *
 * Phases run in the registry's ascending order; tasks inside one phase run in
 * parallel under `allSettled`, so one failure neither aborts its phase-mates nor
 * stops the later phases (pruning still runs behind a failed refresh). The run
 * then rejects with a {@link CronRunError} so the verdict is still `failed`.
 *
 * `fetch` and `onRequest` are `@final`: a subclass that redeclares either is
 * refused at construction.
 *
 * ## Extending (flexible)
 *
 * - {@link createRegistry} — required: the tasks for this run (it receives the
 *   cron expression, so one object can serve several schedules).
 * - {@link onRunStart} / {@link onRunComplete} / {@link onRunError} — lifecycle
 *   hooks (e.g. AWS-AccessBridge starts its collection workflow in `onRunStart`).
 * - {@link maxRunAgeMs}, {@link now}, {@link logger} — the expiry window, the
 *   clock and the log port.
 */
abstract class CronTasksDurableObject<TEnv = Env> extends AbstractDurableObjectWorker<TEnv> {
  private currentRun: ActiveRun | null = null;

  public constructor(ctx: ConstructorParameters<typeof DurableObject>[0], env: TEnv) {
    super(ctx, env);
    assertFinalMembers(this, CronTasksDurableObject, ['fetch', 'onRequest']);
  }

  /**
   * @final The `/run` contract. Not an extension point — see the class note.
   */
  protected async onRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== CRON_TASKS_RUN_PATH) {
      return Response.json({ error: 'Not Found' }, { status: 404 });
    }
    if (request.method !== 'POST') {
      return Response.json({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } });
    }
    if (this.currentRun !== null) {
      const ageMs = this.now() - this.currentRun.startedAt;
      const maxAgeMs = this.maxRunAgeMs();
      if (ageMs < maxAgeMs) {
        return CronTasksDurableObject.answer('already_running', 202);
      }
      this.logger().warn('Expiring a cron run that outlived the maximum age; starting a new one', { ageMs, maxAgeMs });
      this.currentRun = null;
    }

    const startedAt = this.now();
    const run: ActiveRun = { promise: this.execute(request, startedAt), startedAt };
    this.currentRun = run;
    try {
      await run.promise;
      return CronTasksDurableObject.answer('completed', 200);
    } catch {
      // The failure was already reported through `onRunError`; the caught value
      // is not logged here because it may carry task text.
      return CronTasksDurableObject.answer('failed', 500);
    } finally {
      if (this.currentRun === run) {
        this.currentRun = null;
      }
    }
  }

  /**
   * The tasks for one run. Called once per accepted `POST /run`.
   */
  protected abstract createRegistry(env: TEnv, run: CronRunContext): TaskRegistry;

  /**
  Runs before the first phase. A rejection fails the run.
  */
  protected onRunStart(_run: CronRunContext): Promise<void> | void {
    // Default: nothing.
  }

  /**
  Runs after every phase settled with no task failure.
  */
  protected onRunComplete(_run: CronRunContext): Promise<void> | void {
    // Default: nothing.
  }

  /**
   * Runs when the run failed, before the 500 is answered.
   *
   * The default logs a static line and the failure count only. Override to
   * route the causes (`error.failures` on a {@link CronRunError}) through a
   * redactor; a rejection from this hook is swallowed so it cannot mask the
   * original failure.
   */
  protected onRunError(run: CronRunContext, error: unknown): Promise<void> | void {
    const failures = error instanceof CronRunError ? error.failures.length : 1;
    this.logger().error('Cron task run failed', { cron: run.cron, failures });
  }

  /**
  How long a live run holds the `already_running` guard. Default 15 minutes.
  */
  protected maxRunAgeMs(): number {
    return DEFAULT_MAX_RUN_AGE_MS;
  }

  /**
  The clock, in epoch milliseconds. Override to inject a test clock.
  */
  protected now(): number {
    return Date.now();
  }

  /**
   * The log port. Every line this class writes is a static message plus
   * numeric or cron fields — never a caught value.
   */
  protected logger(): Logger {
    return createLogger('CronTasks');
  }

  private async execute(request: Request, startedAt: number): Promise<void> {
    const run = await this.readRun(request, startedAt);
    try {
      await this.onRunStart(run);
      await this.runPhases(this.createRegistry(this.env, run), run);
      await this.onRunComplete(run);
    } catch (error: unknown) {
      try {
        await this.onRunError(run, error);
      } catch {
        this.logger().warn('Cron onRunError hook rejected', { cron: run.cron });
      }
      throw error;
    }
  }

  private async runPhases(registry: TaskRegistry, run: CronRunContext): Promise<void> {
    const event: ScheduledControllerLike = { cron: run.cron, scheduledTime: run.scheduledTime, noRetry: (): void => undefined };
    const ctx: ExecutionContextLike = this.createExecutionContext();
    const env = this.env as unknown as ScheduledTaskEnv;
    const failures: unknown[] = [];
    for (const phase of registry.phases()) {
      const tasks: readonly AbstractScheduledTask[] = registry.tasksForPhase(phase);
      const settled = await Promise.allSettled(tasks.map((task) => task.handle(event, env, ctx)));
      for (const result of settled) {
        if (result.status === 'rejected') failures.push(result.reason);
      }
    }
    if (failures.length > 0) throw new CronRunError(failures);
  }

  /**
   * The request body, leniently: a malformed body still runs (with the current
   * time and an empty cron), because a skipped tick is worse than a tick with
   * synthesized metadata — but it is logged, since it means the trigger is wrong.
   */
  private async readRun(request: Request, startedAt: number): Promise<CronRunContext> {
    let payload: { cron?: unknown; scheduledTime?: unknown } = {};
    try {
      const parsed: unknown = await request.json();
      if (parsed !== null && typeof parsed === 'object') payload = parsed;
    } catch {
      this.logger().warn('Cron trigger body was not valid JSON; falling back to defaults');
    }
    return {
      cron: typeof payload.cron === 'string' ? payload.cron : '',
      scheduledTime: typeof payload.scheduledTime === 'number' ? payload.scheduledTime : startedAt,
      startedAt,
    };
  }

  private static answer(status: CronRunStatus, httpStatus: number): Response {
    return Response.json({ status }, { status: httpStatus });
  }
}

export { CronRunError, CronTasksDurableObject };
