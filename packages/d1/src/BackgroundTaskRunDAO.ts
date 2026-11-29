import { CryptoIdGenerator, CursorCodec, SYSTEM_CLOCK, UNMETERED_SUBREQUESTS } from '@rexezuge/shared';
import type { Clock, IdGenerator, SubrequestMeter } from '@rexezuge/shared';
import { BaseDAO } from './BaseDAO.ts';
import type { BilledRowsForTable } from './BaseDAO.ts';
import type { D1Queryable } from './D1Types.ts';
import { BACKGROUND_TASK_RUNS_TABLE } from './backgroundTaskRunsSchema.ts';
import type {
  BackgroundTaskRun,
  BackgroundTaskRunList,
  BackgroundTaskRunRow,
  BackgroundTaskRunStatus,
  CompleteTaskRunInput,
  ListTaskRunsOptions,
  StartTaskRunInput,
} from './backgroundTaskRunsSchema.ts';

const RUN_COLUMNS =
  'run_id, task_type, application_id, status, items_processed, items_failed, summary, details, error_message, started_at, completed_at, created_at';

interface BackgroundTaskRunDAOOptions {
  /**
  Wall clock for `started_at` / `completed_at`. Default: the system clock.
  */
  clock?: Clock;
  /**
  Run-id source. Default: `crypto.randomUUID`.
  */
  ids?: IdGenerator;
  /**
  Forwarded to `BaseDAO`.
  */
  billedRowsForTable?: BilledRowsForTable;
}

/**
 * Cron task-run history: the `background_task_runs` table.
 *
 * Implements `@rexezuge/runtime`'s `TaskRunRecorder` port **structurally**
 * (`startRun` / `succeedRun` / `failRun` / `skipRun`) — `d1` does not depend on
 * `runtime`, so the shape is matched rather than imported, and a composition
 * root passes an instance straight to `AbstractScheduledTask.createRunRecorder`.
 * It is also a runtime `PruningTarget` through {@link deleteOlderThan}.
 *
 * Converged from `packages/backend-data/src/dao/BackgroundTaskRunDAO.ts` in
 * AWS-AccessBridge, Mail-Bee, Mail-Meow and Mail-Otter. Decisions taken once:
 *
 * - `partial_success` is derived (`itemsFailed > 0`), never chosen by a caller.
 * - A skip reason is a **summary**, not an `error_message` (AWS wrote the
 *   latter, so a skipped tick read as an error on the task-runs screen).
 * - The prune never deletes a `running` row: a run old *because it is stuck*
 *   is the row an operator needs to see.
 * - Listing is keyset-paginated on `(started_at, run_id)`; an offset would
 *   skip a run whenever a concurrent prune deleted one.
 * - `details` that fail to parse come back as the raw string, not an exception.
 *
 * ## Extending
 *
 * Ownership scoping (the Mail-* `listForUser` join through
 * `connected_applications`) is the repo's domain: subclass and add the query,
 * reusing {@link toRun} and {@link RUN_COLUMNS_SQL}.
 */
class BackgroundTaskRunDAO extends BaseDAO {
  /**
  The column list every read selects, for a subclass query.
  */
  protected static readonly RUN_COLUMNS_SQL: string = RUN_COLUMNS;

  private readonly clock: Clock;
  private readonly ids: IdGenerator;

  public constructor(database: D1Queryable, meter: SubrequestMeter = UNMETERED_SUBREQUESTS, options: BackgroundTaskRunDAOOptions = {}) {
    super(database, meter, { billedRowsForTable: options.billedRowsForTable });
    this.clock = options.clock ?? SYSTEM_CLOCK;
    this.ids = options.ids ?? new CryptoIdGenerator();
  }

  public async startRun(input: StartTaskRunInput): Promise<string> {
    const runId = this.ids.randomUUID();
    const now = this.nowSeconds();
    await this.run(
      `INSERT INTO ${BACKGROUND_TASK_RUNS_TABLE}
         (run_id, task_type, application_id, status, items_processed, items_failed, started_at, created_at)
       VALUES (?, ?, ?, 'running', 0, 0, ?, ?)`,
      [runId, input.taskType, input.applicationId ?? null, now, now],
    );
    return runId;
  }

  public async succeedRun(runId: string, input: CompleteTaskRunInput): Promise<void> {
    const status: BackgroundTaskRunStatus = input.itemsFailed > 0 ? 'partial_success' : 'success';
    await this.complete(runId, status, null, input);
  }

  /**
   * `errorMessage` reaches a user through the task-runs screen; the caller
   * (`AbstractScheduledTask.describeFailure`) is where it is redacted.
   */
  public async failRun(runId: string, errorMessage: string, partial?: Partial<CompleteTaskRunInput>): Promise<void> {
    await this.complete(runId, 'error', errorMessage, partial ?? {});
  }

  public async skipRun(runId: string, reason?: string): Promise<void> {
    await this.run(`UPDATE ${BACKGROUND_TASK_RUNS_TABLE} SET status = 'skipped', summary = ?, completed_at = ? WHERE run_id = ?`, [
      reason ?? null,
      this.nowSeconds(),
      runId,
    ]);
  }

  public async getById(runId: string): Promise<BackgroundTaskRun | null> {
    const row = await this.findRowById<BackgroundTaskRunRow>(BACKGROUND_TASK_RUNS_TABLE, runId, { idColumn: 'run_id' });
    return row ? BackgroundTaskRunDAO.toRun(row) : null;
  }

  /**
   * One page of runs, newest first. `limit` is clamped to 1–100 (default 25).
   * A malformed cursor restarts from the first page rather than failing.
   */
  public async listRuns(options: ListTaskRunsOptions = {}): Promise<BackgroundTaskRunList> {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 25), 1), 100);
    const conditions: string[] = [];
    const bindings: Array<string | number> = [];
    const filters: Array<[string, string | undefined]> = [
      ['task_type', options.taskType],
      ['application_id', options.applicationId],
      ['status', options.status],
    ];
    for (const [column, value] of filters) {
      if (value === undefined) continue;
      conditions.push(`${column} = ?`);
      bindings.push(value);
    }
    const cursor = BackgroundTaskRunDAO.parseCursor(options.cursor);
    if (cursor) {
      conditions.push('(started_at < ? OR (started_at = ? AND run_id < ?))');
      bindings.push(cursor.startedAt, cursor.startedAt, cursor.runId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await this.all<BackgroundTaskRunRow>(
      `SELECT ${RUN_COLUMNS} FROM ${BACKGROUND_TASK_RUNS_TABLE} ${where} ORDER BY started_at DESC, run_id DESC LIMIT ?`,
      [...bindings, limit + 1],
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const list: BackgroundTaskRunList = { runs: page.map((row) => BackgroundTaskRunDAO.toRun(row)) };
    if (rows.length > limit && last) list.nextCursor = CursorCodec.encode({ startedAt: last.started_at, runId: last.run_id });
    return list;
  }

  /**
   * One bounded batch of finished runs started before `cutoff` (unix seconds,
   * exclusive). `running` rows are kept — see the class note. This is the
   * runtime `PruningTarget` port.
   */
  public deleteOlderThan(cutoff: number, limit: number): Promise<number> {
    return this.deleteRowsOlderThan(BACKGROUND_TASK_RUNS_TABLE, 'started_at', cutoff, limit, {
      idColumn: 'run_id',
      extraCondition: "status != 'running'",
    });
  }

  /**
  The external shape of one row.
  */
  protected static toRun(row: BackgroundTaskRunRow): BackgroundTaskRun {
    return {
      runId: row.run_id,
      taskType: row.task_type,
      applicationId: row.application_id,
      status: row.status,
      itemsProcessed: row.items_processed,
      itemsFailed: row.items_failed,
      summary: row.summary,
      details: BackgroundTaskRunDAO.parseDetails(row.details),
      errorMessage: row.error_message,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      createdAt: row.created_at,
    };
  }

  private async complete(
    runId: string,
    status: BackgroundTaskRunStatus,
    errorMessage: string | null,
    input: Partial<CompleteTaskRunInput>,
  ): Promise<void> {
    await this.run(
      `UPDATE ${BACKGROUND_TASK_RUNS_TABLE}
       SET status = ?, error_message = ?, items_processed = ?, items_failed = ?, summary = ?, details = ?, completed_at = ?
       WHERE run_id = ?`,
      [
        status,
        errorMessage,
        input.itemsProcessed ?? 0,
        input.itemsFailed ?? 0,
        input.summary ?? null,
        input.details === undefined ? null : JSON.stringify(input.details),
        this.nowSeconds(),
        runId,
      ],
    );
  }

  private nowSeconds(): number {
    return Math.floor(this.clock.now() / 1000);
  }

  private static parseDetails(details: string | null): unknown {
    if (details === null) return null;
    try {
      return JSON.parse(details) as unknown;
    } catch {
      return details;
    }
  }

  private static parseCursor(cursor: string | undefined): { startedAt: number; runId: string } | null {
    const parsed = CursorCodec.decode<{ startedAt?: unknown; runId?: unknown }>(cursor);
    if (!parsed || typeof parsed.startedAt !== 'number' || typeof parsed.runId !== 'string') return null;
    return { startedAt: parsed.startedAt, runId: parsed.runId };
  }
}

export { BackgroundTaskRunDAO };
export type { BackgroundTaskRunDAOOptions };
