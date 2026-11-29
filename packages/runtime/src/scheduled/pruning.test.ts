import { describe, expect, it } from 'vitest';
import { AbstractPruningTask, DEFAULT_PRUNE_BATCH_SIZE, DEFAULT_PRUNE_MAX_BATCHES } from './AbstractPruningTask.ts';
import type { PruningBudget, PruningTarget } from './AbstractPruningTask.ts';
import type { TaskRunRecorder, TaskRunSummary } from './index.ts';

const NOW_MS = 1_700_000_000_000;
const event = { cron: '', scheduledTime: 0, noRetry: (): void => undefined };
const ctx = { waitUntil: (): void => undefined, passThroughOnException: (): void => undefined };

/**
A target that holds `backlog` rows and records every call.
*/
function target(backlog: number): PruningTarget & { calls: Array<[number, number]> } {
  let remaining = backlog;
  const calls: Array<[number, number]> = [];
  return {
    calls,
    deleteOlderThan: async (cutoff: number, limit: number): Promise<number> => {
      calls.push([cutoff, limit]);
      const removed = Math.min(limit, remaining);
      remaining -= removed;
      return removed;
    },
  };
}

interface Knobs {
  days?: number | null;
  batch?: number;
  max?: number;
  budget?: PruningBudget | null;
}

function recorder(): TaskRunRecorder & { results: TaskRunSummary[] } {
  const results: TaskRunSummary[] = [];
  return {
    results,
    startRun: async () => 'run-1',
    succeedRun: async (_id, result) => void results.push(result),
    failRun: async () => {},
    skipRun: async () => {},
  };
}

class Prune extends AbstractPruningTask {
  public readonly runs = recorder();
  public constructor(
    private readonly rows: PruningTarget,
    private readonly knobs: Knobs = {},
  ) {
    super();
  }
  protected getTaskType(): string {
    return 'prune';
  }
  protected createRunRecorder(): TaskRunRecorder {
    return this.runs;
  }
  protected retentionDays(): number | null {
    return this.knobs.days === undefined ? 30 : this.knobs.days;
  }
  protected createTarget(): PruningTarget {
    return this.rows;
  }
  protected override batchSize(): number {
    return this.knobs.batch ?? super.batchSize({});
  }
  protected override maxBatches(): number {
    return this.knobs.max ?? super.maxBatches({});
  }
  protected override budget(): PruningBudget | null {
    return this.knobs.budget === undefined ? super.budget({}) : this.knobs.budget;
  }
  protected override now(): number {
    return NOW_MS;
  }
}

async function run(task: Prune): Promise<TaskRunSummary> {
  await task.handle(event, {}, ctx);
  const [summary] = task.runs.results;
  if (!summary) throw new Error('no run recorded');
  return summary;
}

describe('AbstractPruningTask', () => {
  it('computes a unix-seconds cutoff and drains until a short batch', async () => {
    const rows = target(25);
    const summary = await run(new Prune(rows, { batch: 10 }));
    const cutoff = Math.floor(NOW_MS / 1000) - 30 * 86_400;
    expect(rows.calls).toEqual([
      [cutoff, 10],
      [cutoff, 10],
      [cutoff, 10],
    ]);
    expect(summary).toEqual({
      itemsProcessed: 25,
      itemsFailed: 0,
      summary: 'Deleted 25 rows',
      details: { retentionDays: 30, cutoff, batches: 3, stoppedBy: 'drained' },
    });
  });

  it('stops at the batch cap and says the rest is pruned next run', async () => {
    const rows = target(1000);
    const summary = await run(new Prune(rows, { batch: 10, max: 2 }));
    expect(rows.calls).toHaveLength(2);
    expect(summary.itemsProcessed).toBe(20);
    expect(summary.summary).toContain('batch cap reached');
  });

  it('stops before a batch the budget cannot afford', async () => {
    let allowance = 1;
    const budget: PruningBudget = { canAfford: () => allowance-- > 0 };
    const rows = target(1000);
    const summary = await run(new Prune(rows, { batch: 10, budget }));
    expect(rows.calls).toHaveLength(1);
    expect(summary.summary).toContain('subrequest budget reached');
  });

  it('records a disabled run when retention is null', async () => {
    const rows = target(5);
    const summary = await run(new Prune(rows, { days: null }));
    expect(rows.calls).toHaveLength(0);
    expect(summary.details).toMatchObject({ stoppedBy: 'disabled' });
  });

  it.each([NaN, -1, 0, Infinity])('fails the run for an invalid retention of %s instead of deleting', async (days) => {
    const rows = target(5);
    const task = new Prune(rows, { days });
    await expect(task.handle(event, {}, ctx)).rejects.toBeInstanceOf(RangeError);
    expect(rows.calls).toHaveLength(0);
  });

  it('falls back to the defaults for a nonsensical batch size or cap', async () => {
    const rows = target(0);
    await run(new Prune(rows, { batch: 0, max: 1.5 }));
    expect(rows.calls).toEqual([[expect.any(Number), DEFAULT_PRUNE_BATCH_SIZE]]);
    expect(DEFAULT_PRUNE_MAX_BATCHES).toBe(20);
  });

  it('refuses a subclass that overrides the @final loop', () => {
    class Hijack extends Prune {
      protected override async handleScheduledTask(): Promise<TaskRunSummary> {
        return { itemsProcessed: 0, itemsFailed: 0 };
      }
    }
    expect(() => new Hijack(target(0))).toThrow(/overrides handleScheduledTask\(\)/);
  });
});
