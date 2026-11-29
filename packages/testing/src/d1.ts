/**
 * An in-memory D1 double: a **statement-recording fake with programmable
 * results**, not a SQL engine.
 *
 * No SQLite is available to the family's unit pool (no `better-sqlite3`, no
 * `sql.js` in any repo), and the unit suites do not need one: every
 * `test/dao/*.test.ts` hand-rolls the same object, `{ prepare: vi.fn().mockReturnValue(stmt) }`
 * with a `bind` that returns the statement, and asserts on the SQL it was handed.
 * This is that object, written once. A test that needs *real* SQL semantics
 * (constraints, joins, migrations) belongs in the integration pool, where
 * `createMigrationHelper` from `@rexezuge/tooling` runs the real migrations
 * against workerd's D1.
 *
 * ```ts
 * const db = createMemoryD1();
 * db.when(/FROM users WHERE id = \?/, { rows: [{ id: 'u1', email: 'a@example.com' }] });
 * db.when(/^DELETE FROM sessions/, { changes: 3 });
 *
 * const dao = new UserDAO(db.asD1<D1Database>());
 * await dao.find('u1');
 * expect(db.calls[0]).toMatchObject({ method: 'first', params: ['u1'] });
 * ```
 *
 * Unmatched statements succeed with no rows and `changes: 0`, which is what an
 * empty database answers, so a test programs only the statements it cares about.
 */

/**
One value D1 accepts as a bound parameter.
*/
export type D1Param = string | number | boolean | null | ArrayBuffer | Uint8Array;

/**
How a statement was executed.
*/
export type D1Method = 'first' | 'all' | 'run' | 'raw';

/**
One executed statement, in order.
*/
export interface D1Call {
  readonly sql: string;
  readonly params: readonly D1Param[];
  readonly method: D1Method;
}

/**
The meta D1 reports; only the fields a DAO reads are modelled.
*/
export interface D1Meta {
  changes: number;
  last_row_id: number;
  rows_read: number;
  rows_written: number;
  duration: number;
}

/**
The result shape of `all()` / `run()`.
*/
export interface D1ResultLike<T = Record<string, unknown>> {
  success: boolean;
  results: T[];
  meta: D1Meta;
  error?: string;
}

type Row = Record<string, unknown>;

/**
What a matching statement answers. Every field is optional.
*/
export interface D1Answer {
  /**
  Rows for `all()` / `raw()`, and the source of `first()` unless `first` is given.
  */
  readonly rows?: readonly Row[] | ((call: D1Call) => readonly Row[]);
  /**
  Overrides `first()`: a row, or `null` for "no such row".
  */
  readonly first?: Row | null | ((call: D1Call) => Row | null);
  /**
  `meta.changes` for a write.
  */
  readonly changes?: number;
  /**
  `meta.last_row_id` for an insert.
  */
  readonly lastRowId?: number;
  /**
  Resolve `{ success: false, error }`, which is how D1 reports a failed write.
  */
  readonly error?: string;
  /**
  Reject with this, which is how D1 reports a transport failure.
  */
  readonly throws?: Error;
  /**
  Answer once, then fall through to earlier rules.
  */
  readonly once?: boolean;
}

/**
A statement matcher: substring, pattern, or predicate on the call.
*/
export type D1Matcher = string | RegExp | ((call: D1Call) => boolean);

interface Rule {
  readonly matcher: D1Matcher;
  readonly answer: D1Answer;
  spent: boolean;
}

function matches(matcher: D1Matcher, call: D1Call): boolean {
  if (typeof matcher === 'string') return call.sql.includes(matcher);
  if (typeof matcher === 'function') return matcher(call);
  return matcher.test(call.sql);
}

function metaFor(answer: D1Answer | null, rows: number): D1Meta {
  const changes = answer?.changes ?? 0;
  return { changes, last_row_id: answer?.lastRowId ?? 0, rows_read: rows, rows_written: changes, duration: 0 };
}

/**
A prepared statement: `bind` returns the statement itself, as the real builder does.
*/
export class MemoryD1Statement {
  private params: D1Param[] = [];

  constructor(
    private readonly db: MemoryD1,
    readonly sql: string,
  ) {}

  bind(...params: D1Param[]): this {
    this.params = params;
    return this;
  }

  first<T = Row>(column?: string): Promise<T | null> {
    return attempt(() => {
      const { answer, call } = this.db.execute(this.sql, this.params, 'first');
      const rows = this.db.rowsOf(answer, call);
      const row = answer?.first === undefined ? (rows[0] ?? null) : typeof answer.first === 'function' ? answer.first(call) : answer.first;
      if (row === null || column === undefined) return row as T | null;
      return row[column] as T;
    });
  }

  all<T = Row>(): Promise<D1ResultLike<T>> {
    return attempt(() => this.settle<T>('all'));
  }

  run<T = Row>(): Promise<D1ResultLike<T>> {
    return attempt(() => this.settle<T>('run'));
  }

  raw<T = unknown[]>(): Promise<T[]> {
    return attempt(() => {
      const { answer, call } = this.db.execute(this.sql, this.params, 'raw');
      return this.db.rowsOf(answer, call).map((row) => Object.values(row)) as T[];
    });
  }

  /**
  Execute synchronously as `method`; used by `MemoryD1.batch` (as a `run`).
  */
  settle<T = Row>(method: D1Method = 'run'): D1ResultLike<T> {
    const { answer, call } = this.db.execute(this.sql, this.params, method);
    return this.db.resultOf<T>(answer, call);
  }
}

/**
A programmed `throws` rejects the returned promise rather than throwing at the call site, as D1 does.
*/
function attempt<T>(body: () => T): Promise<T> {
  try {
    return Promise.resolve(body());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export class MemoryD1 {
  /**
  Every executed statement, oldest first. `batch` records each member as a `run`.
  */
  readonly calls: D1Call[] = [];
  /**
  The statements handed to each `batch()` call.
  */
  readonly batches: D1Call[][] = [];
  private rules: Rule[] = [];

  /**
  Program an answer. The most recently added matching rule wins.
  */
  when(matcher: D1Matcher, answer: D1Answer = {}): this {
    this.rules.push({ matcher, answer, spent: false });
    return this;
  }

  /**
  Forget the calls and the programmed answers.
  */
  reset(): void {
    this.calls.length = 0;
    this.batches.length = 0;
    this.rules = [];
  }

  /**
  The calls whose SQL matches.
  */
  callsMatching(matcher: D1Matcher): D1Call[] {
    return this.calls.filter((call) => matches(matcher, call));
  }

  prepare(sql: string): MemoryD1Statement {
    return new MemoryD1Statement(this, sql);
  }

  batch<T = Row>(statements: readonly MemoryD1Statement[]): Promise<D1ResultLike<T>[]> {
    const before = this.calls.length;
    return attempt(() => {
      try {
        return statements.map((statement) => statement.settle<T>());
      } finally {
        this.batches.push(this.calls.slice(before));
      }
    });
  }

  exec(sql: string): Promise<{ count: number; duration: number }> {
    this.calls.push({ sql, params: [], method: 'run' });
    return Promise.resolve({ count: 1, duration: 0 });
  }

  /**
   * D1 Sessions: the same recorder, with a bookmark that advances per session.
   * `createApiApp({ d1: { bookmarks } })` tests read it.
   */
  withSession(bookmark?: string): MemoryD1 & { getBookmark(): string | null } {
    const session = Object.assign(Object.create(this) as MemoryD1, { getBookmark: () => bookmark ?? 'bookmark-0' });
    return session;
  }

  /**
  Cast to the platform type: `db.asD1<D1Database>()` (the type is ambient in a consumer, not here).
  */
  asD1<T>(): T {
    return this as unknown as T;
  }

  /**
  @internal Used by {@link MemoryD1Statement}.
  */
  execute(sql: string, params: readonly D1Param[], method: D1Method): { answer: D1Answer | null; call: D1Call } {
    const call: D1Call = { sql, params: [...params], method };
    this.calls.push(call);
    const rule = this.rules.findLast((candidate) => !candidate.spent && matches(candidate.matcher, call));
    if (rule?.answer.once) rule.spent = true;
    if (rule?.answer.throws !== undefined) throw rule.answer.throws;
    return { answer: rule?.answer ?? null, call };
  }

  /**
  @internal
  */
  rowsOf(answer: D1Answer | null, call: D1Call): readonly Row[] {
    const rows = answer?.rows ?? [];
    return typeof rows === 'function' ? rows(call) : rows;
  }

  /**
  @internal
  */
  resultOf<T>(answer: D1Answer | null, call: D1Call): D1ResultLike<T> {
    const rows = this.rowsOf(answer, call) as T[];
    const failed = answer?.error !== undefined;
    return { success: !failed, results: failed ? [] : rows, meta: metaFor(answer, rows.length), ...(failed && { error: answer.error }) };
  }
}

/**
A fresh, empty D1 double.
*/
export function createMemoryD1(): MemoryD1 {
  return new MemoryD1();
}
