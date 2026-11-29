/**
 * The `background_task_runs` table: its SQL, its row, and the DAO's I/O types.
 *
 * Converged from the four copies of the table (AWS-AccessBridge
 * `0030_squash.sql`, Mail-Bee `0001_initial.sql`, Mail-Meow
 * `0008_background_task_runs.sql`, Mail-Otter `0023_background_task_runs.sql`).
 * The canonical form is the Mail-* one — `application_id` included, both
 * indexes — **without** the `REFERENCES connected_applications(...)` clause,
 * which names a table the kit does not own. A repo that wants the cascade keeps
 * its own migration; the column shape is identical, so this DAO works on both.
 */

const BACKGROUND_TASK_RUNS_TABLE = 'background_task_runs';

/**
 * The fresh-install DDL. Idempotent (`IF NOT EXISTS`), so a repo whose table
 * already exists can apply it unchanged; split and run it through
 * `executableStatements`, or paste it into a migration file.
 */
const BACKGROUND_TASK_RUNS_SCHEMA = `CREATE TABLE IF NOT EXISTS background_task_runs (
  run_id TEXT PRIMARY KEY,
  task_type TEXT NOT NULL,
  application_id TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  items_processed INTEGER NOT NULL DEFAULT 0,
  items_failed INTEGER NOT NULL DEFAULT 0,
  summary TEXT,
  details TEXT,
  error_message TEXT,
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  created_at INTEGER NOT NULL,
  CHECK (status IN ('running', 'success', 'partial_success', 'error', 'skipped'))
);

CREATE INDEX IF NOT EXISTS idx_btr_app_started
  ON background_task_runs (application_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_btr_type_started
  ON background_task_runs (task_type, started_at DESC);
`;

/**
 * The migration this package ships, in the `{ name, sql }` shape
 * `@rexezuge/identity`'s `IDENTITY_MIGRATIONS` uses. The name is a suggestion;
 * number it into the repo's own sequence.
 */
const BACKGROUND_TASK_RUNS_MIGRATION: Readonly<{ name: string; sql: string }> = {
  name: 'background_task_runs.sql',
  sql: BACKGROUND_TASK_RUNS_SCHEMA,
};

/**
 * The upgrade for a table that predates `application_id` (AWS-AccessBridge's
 * `0030_squash.sql`). **Not idempotent** — SQLite has no `ADD COLUMN IF NOT
 * EXISTS` — so it goes into one numbered migration, applied once.
 */
const BACKGROUND_TASK_RUNS_ADD_APPLICATION_ID = `ALTER TABLE background_task_runs ADD COLUMN application_id TEXT;

CREATE INDEX IF NOT EXISTS idx_btr_app_started
  ON background_task_runs (application_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_btr_type_started
  ON background_task_runs (task_type, started_at DESC);
`;

type BackgroundTaskRunStatus = 'running' | 'success' | 'partial_success' | 'error' | 'skipped';

/**
One stored row.
*/
interface BackgroundTaskRunRow {
  run_id: string;
  task_type: string;
  application_id: string | null;
  status: BackgroundTaskRunStatus;
  items_processed: number;
  items_failed: number;
  summary: string | null;
  details: string | null;
  error_message: string | null;
  started_at: number;
  completed_at: number | null;
  created_at: number;
}

/**
One run, as a service reads it.
*/
interface BackgroundTaskRun {
  runId: string;
  taskType: string;
  applicationId: string | null;
  status: BackgroundTaskRunStatus;
  itemsProcessed: number;
  itemsFailed: number;
  summary: string | null;
  details: unknown;
  errorMessage: string | null;
  startedAt: number;
  completedAt: number | null;
  createdAt: number;
}

/**
One page. `nextCursor` is omitted on the last page.
*/
interface BackgroundTaskRunList {
  runs: BackgroundTaskRun[];
  nextCursor?: string;
}

/**
`TaskRunRecorder.startRun`'s argument.
*/
interface StartTaskRunInput {
  taskType: string;
  applicationId?: string;
}

/**
`TaskRunRecorder.succeedRun`'s argument (runtime's `TaskRunSummary`).
*/
interface CompleteTaskRunInput {
  itemsProcessed: number;
  itemsFailed: number;
  summary?: string;
  details?: unknown;
}

interface ListTaskRunsOptions {
  taskType?: string;
  applicationId?: string;
  status?: BackgroundTaskRunStatus;
  cursor?: string;
  limit?: number;
}

export { BACKGROUND_TASK_RUNS_ADD_APPLICATION_ID, BACKGROUND_TASK_RUNS_MIGRATION, BACKGROUND_TASK_RUNS_SCHEMA, BACKGROUND_TASK_RUNS_TABLE };
export type {
  BackgroundTaskRun,
  BackgroundTaskRunList,
  BackgroundTaskRunRow,
  BackgroundTaskRunStatus,
  CompleteTaskRunInput,
  ListTaskRunsOptions,
  StartTaskRunInput,
};
