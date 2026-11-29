import { assertFinalMembers } from '../base/finalMembers.ts';
import { AbstractScheduledTask } from './index.ts';
import type { ExecutionContextLike, ScheduledControllerLike, ScheduledTaskEnv, TaskRunSummary } from './index.ts';

/**
 * The DAO port a pruning task deletes through.
 *
 * One bounded batch per call: delete at most `limit` rows older than `cutoff`
 * (exclusive) and answer how many went. `@rexezuge/d1`'s
 * `BackgroundTaskRunDAO.deleteOlderThan` satisfies it, and any `BaseDAO`
 * subclass can in one line through its `deleteRowsOlderThan` helper.
 *
 * The cutoff is a number in whatever unit the table stores; the default
 * {@link AbstractPruningTask.cutoffFor} produces unix **seconds**, the unit
 * every family table uses. Override it for a millisecond or ISO column.
 */
interface PruningTarget {
  deleteOlderThan(cutoff: number, limit: number): Promise<number>;
}

/**
 * The budget a pruning run stops against. A `SubrequestMeter` from
 * `@rexezuge/shared` satisfies it.
 *
 * The task only **asks**; it never charges. The DAO behind the
 * {@link PruningTarget} charges each statement (every `BaseDAO` statement
 * does), so a charge here would count each batch twice.
 */
interface PruningBudget {
  canAfford(count?: number): boolean;
}

/**
Why a run stopped.
*/
type PruningStopReason = 'drained' | 'batch_cap' | 'budget' | 'disabled';

/**
The `details` recorded on every pruning run.
*/
interface PruningDetails {
  readonly retentionDays: number | null;
  readonly cutoff: number | null;
  readonly batches: number;
  readonly stoppedBy: PruningStopReason;
}

const DEFAULT_PRUNE_BATCH_SIZE = 500;

/**
 * Upper bound on batches per run.
 *
 * Pruning runs inside a Durable Object request, so an unbounded loop over a
 * large backlog issues thousands of sequential D1 round trips and exhausts the
 * CPU budget partway through (Cloudflare error 1102), leaving the work half done
 * and the run reported as a failure. The next tick continues from where this one
 * stopped.
 */
const DEFAULT_PRUNE_MAX_BATCHES = 20;

const SECONDS_PER_DAY = 86_400;

/**
 * Template Method for retention-based pruning.
 *
 * Converged from `apps/background/src/scheduled/AbstractPruningTask.ts` in
 * AWS-AccessBridge, Mail-Bee, Mail-Meow and Mail-Otter: the cutoff, the
 * bounded batch loop (Mail-Meow's `pruneInBatches`, with its batch cap and the
 * "remaining rows are pruned on the next run" summary), and the run summary.
 * Added in convergence: a {@link PruningBudget} check before every batch, and a
 * retention that is validated rather than trusted — a misparsed env var
 * (`NaN`, a negative number) must fail the run, not delete the table.
 *
 * `handle` and `handleScheduledTask` are `@final`: a subclass that redeclares
 * either is refused at construction.
 *
 * ## Extending
 *
 * - {@link retentionDays} and {@link createTarget} — required.
 * - {@link batchSize}, {@link maxBatches}, {@link budget}, {@link now},
 *   {@link cutoffFor} — optional, with documented defaults.
 * - Everything on `AbstractScheduledTask` — `getTaskType`, `createRunRecorder`,
 *   `describeFailure`, `logger`.
 */
abstract class AbstractPruningTask<TEnv extends ScheduledTaskEnv = ScheduledTaskEnv> extends AbstractScheduledTask<TEnv> {
  public constructor() {
    super();
    assertFinalMembers(this, AbstractPruningTask, ['handle', 'handleScheduledTask']);
  }

  /**
   * The retention window, in days. Must be a positive finite number; `null`
   * disables pruning for this run (recorded as `stoppedBy: 'disabled'`).
   */
  protected abstract retentionDays(env: TEnv): number | null;

  /**
  The DAO the batches delete through.
  */
  protected abstract createTarget(env: TEnv): PruningTarget;

  /**
  Rows per batch. Default 500.
  */
  protected batchSize(_env: TEnv): number {
    return DEFAULT_PRUNE_BATCH_SIZE;
  }

  /**
  Batches per run. Default 20.
  */
  protected maxBatches(_env: TEnv): number {
    return DEFAULT_PRUNE_MAX_BATCHES;
  }

  /**
  The subrequest budget to stop against, or `null` (the default) for none.
  */
  protected budget(_env: TEnv): PruningBudget | null {
    return null;
  }

  /**
  The clock, epoch milliseconds.
  */
  protected now(): number {
    return Date.now();
  }

  /**
  The exclusive cutoff passed to the target. Default: unix seconds.
  */
  protected cutoffFor(retentionDays: number, nowMs: number): number {
    return Math.floor(nowMs / 1000) - retentionDays * SECONDS_PER_DAY;
  }

  /**
   * @final The batch loop. Not an extension point.
   */
  protected async handleScheduledTask(_event: ScheduledControllerLike, env: TEnv, _ctx: ExecutionContextLike): Promise<TaskRunSummary> {
    const retentionDays = this.retentionDays(env);
    if (retentionDays === null) {
      return AbstractPruningTask.summarize(0, { retentionDays: null, cutoff: null, batches: 0, stoppedBy: 'disabled' });
    }
    if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
      throw new RangeError(`${this.constructor.name}: retention must be a positive number of days, got ${String(retentionDays)}`);
    }
    const batchSize = AbstractPruningTask.positiveInteger(this.batchSize(env), DEFAULT_PRUNE_BATCH_SIZE);
    const maxBatches = AbstractPruningTask.positiveInteger(this.maxBatches(env), DEFAULT_PRUNE_MAX_BATCHES);
    const cutoff = this.cutoffFor(retentionDays, this.now());
    const target = this.createTarget(env);
    const budget = this.budget(env);

    let deleted = 0;
    let batches = 0;
    let stoppedBy: PruningStopReason = 'batch_cap';
    while (batches < maxBatches) {
      if (budget !== null && !budget.canAfford(1)) {
        stoppedBy = 'budget';
        break;
      }
      const removed = await target.deleteOlderThan(cutoff, batchSize);
      batches += 1;
      deleted += removed;
      if (removed < batchSize) {
        stoppedBy = 'drained';
        break;
      }
    }
    return AbstractPruningTask.summarize(deleted, { retentionDays, cutoff, batches, stoppedBy });
  }

  private static summarize(deleted: number, details: PruningDetails): TaskRunSummary {
    const tail: Record<PruningStopReason, string> = {
      drained: '',
      disabled: '; pruning is disabled',
      batch_cap: '; batch cap reached, remaining rows are pruned on the next run',
      budget: '; subrequest budget reached, remaining rows are pruned on the next run',
    };
    return { itemsProcessed: deleted, itemsFailed: 0, summary: `Deleted ${deleted} rows${tail[details.stoppedBy]}`, details };
  }

  private static positiveInteger(value: number, fallback: number): number {
    return Number.isInteger(value) && value > 0 ? value : fallback;
  }
}

export { AbstractPruningTask, DEFAULT_PRUNE_BATCH_SIZE, DEFAULT_PRUNE_MAX_BATCHES };
export type { PruningBudget, PruningDetails, PruningStopReason, PruningTarget };
