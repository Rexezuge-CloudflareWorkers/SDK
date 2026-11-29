/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { FixedClock, FixedIdGenerator, SubrequestCounter, bytesToBase64 } from '@rexezuge/shared';
import { AesGcmKeyError, encryptSecret } from './aes-gcm.ts';
import type { EncryptedEnvelope } from './aes-gcm.ts';
import { BackgroundTaskRunDAO } from './BackgroundTaskRunDAO.ts';
import {
  BACKGROUND_TASK_RUNS_ADD_APPLICATION_ID,
  BACKGROUND_TASK_RUNS_MIGRATION,
  BACKGROUND_TASK_RUNS_SCHEMA,
} from './backgroundTaskRunsSchema.ts';
import { BaseDAO } from './BaseDAO.ts';
import type { D1PreparedStatement, D1Queryable, D1Result } from './D1Types.ts';
import { EncryptedDAO } from './EncryptedDAO.ts';
import { executableStatements } from './splitSql.ts';

type SqlValue = null | number | bigint | string;

/**
 * A real SQLite behind the structural D1 surface, so the SQL in these DAOs is
 * executed rather than string-matched.
 */
function sqliteD1(): D1Queryable & { exec(sql: string): void } {
  const db = new DatabaseSync(':memory:');
  const prepare = (sql: string, bound: SqlValue[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]): D1PreparedStatement => prepare(sql, values as SqlValue[]),
    first: async <T>(): Promise<T | null> => (db.prepare(sql).get(...bound) as T | undefined) ?? null,
    all: async <T>(): Promise<{ results: T[] }> => ({ results: db.prepare(sql).all(...bound) as T[] }),
    run: async (): Promise<D1Result> => ({ success: true, meta: { changes: Number(db.prepare(sql).run(...bound).changes) } }),
  });
  return {
    prepare: (sql: string) => prepare(sql),
    exec: (sql: string) => {
      for (const statement of executableStatements(sql)) db.exec(statement);
    },
  };
}

const KEY_A = bytesToBase64(new Uint8Array(32).fill(1));
const KEY_B = bytesToBase64(new Uint8Array(32).fill(2));

/**
 * `@rexezuge/runtime`'s `TaskRunRecorder`, restated: d1 cannot import runtime,
 * so the structural match is asserted against a copy of the port's shape.
 */
interface TaskRunRecorderShape {
  startRun(fields: { taskType: string; applicationId?: string }): Promise<string>;
  succeedRun(runId: string, result: { itemsProcessed: number; itemsFailed: number; summary?: string; details?: unknown }): Promise<void>;
  failRun(runId: string, errorMessage: string, partial?: Partial<{ itemsProcessed: number; itemsFailed: number }>): Promise<void>;
  skipRun(runId: string, reason?: string): Promise<void>;
}

/**
`@rexezuge/runtime`'s `PruningTarget`, restated for the same reason.
*/
interface PruningTargetShape {
  deleteOlderThan(cutoff: number, limit: number): Promise<number>;
}

function runsDao(clock = new FixedClock(1_000_000)): { dao: BackgroundTaskRunDAO; db: ReturnType<typeof sqliteD1>; clock: FixedClock } {
  const db = sqliteD1();
  db.exec(BACKGROUND_TASK_RUNS_SCHEMA);
  const ids = new FixedIdGenerator(['r1', 'r2', 'r3', 'r4', 'r5']);
  return { dao: new BackgroundTaskRunDAO(db, undefined, { clock, ids }), db, clock };
}

describe('BackgroundTaskRunDAO', () => {
  it('satisfies the runtime TaskRunRecorder and PruningTarget ports structurally', () => {
    const { dao } = runsDao();
    const recorder: TaskRunRecorderShape = dao;
    const target: PruningTargetShape = dao;
    expect(recorder).toBe(target);
    expect(BACKGROUND_TASK_RUNS_MIGRATION.sql).toBe(BACKGROUND_TASK_RUNS_SCHEMA);
  });

  it('records start, success, partial success, failure and skip', async () => {
    const { dao, clock } = runsDao();
    const ok = await dao.startRun({ taskType: 'refresh' });
    const partial = await dao.startRun({ taskType: 'refresh', applicationId: 'app-1' });
    const failed = await dao.startRun({ taskType: 'prune' });
    const skipped = await dao.startRun({ taskType: 'poll' });
    clock.advanceByMs(5000);
    await dao.succeedRun(ok, { itemsProcessed: 3, itemsFailed: 0, summary: 'done', details: { pages: 2 } });
    await dao.succeedRun(partial, { itemsProcessed: 3, itemsFailed: 1 });
    await dao.failRun(failed, 'redacted failure', { itemsProcessed: 1 });
    await dao.skipRun(skipped, 'nothing to do');

    expect(await dao.getById(ok)).toEqual({
      runId: 'r1',
      taskType: 'refresh',
      applicationId: null,
      status: 'success',
      itemsProcessed: 3,
      itemsFailed: 0,
      summary: 'done',
      details: { pages: 2 },
      errorMessage: null,
      startedAt: 1000,
      completedAt: 1005,
      createdAt: 1000,
    });
    expect(await dao.getById(partial)).toMatchObject({ status: 'partial_success', applicationId: 'app-1' });
    expect(await dao.getById(failed)).toMatchObject({
      status: 'error',
      errorMessage: 'redacted failure',
      itemsProcessed: 1,
      itemsFailed: 0,
    });
    // A skip reason is a summary, not an error.
    expect(await dao.getById(skipped)).toMatchObject({ status: 'skipped', summary: 'nothing to do', errorMessage: null });
    expect(await dao.getById('missing')).toBeNull();
  });

  it('lists newest first with filters and a keyset cursor', async () => {
    const { dao, clock } = runsDao();
    for (const type of ['a', 'b', 'a', 'a']) {
      await dao.startRun({ taskType: type });
      clock.advanceByMs(1000);
    }
    const first = await dao.listRuns({ taskType: 'a', limit: 2 });
    expect(first.runs.map((run) => run.runId)).toEqual(['r4', 'r3']);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await dao.listRuns({ taskType: 'a', limit: 2, cursor: first.nextCursor });
    expect(second.runs.map((run) => run.runId)).toEqual(['r1']);
    expect('nextCursor' in second).toBe(false);
    expect((await dao.listRuns({ status: 'running', cursor: 'garbage' })).runs).toHaveLength(4);
    expect((await dao.listRuns({ applicationId: 'none' })).runs).toHaveLength(0);
    expect((await dao.listRuns({ limit: 0 })).runs).toHaveLength(1);
  });

  it('prunes finished runs older than the cutoff, in bounded batches, never a running one', async () => {
    const { dao, clock } = runsDao();
    const stuck = await dao.startRun({ taskType: 'x' });
    for (let index = 0; index < 3; index++)
      await dao.succeedRun(await dao.startRun({ taskType: 'x' }), { itemsProcessed: 0, itemsFailed: 0 });
    clock.advanceByMs(100_000);
    const recent = await dao.startRun({ taskType: 'x' });
    await dao.succeedRun(recent, { itemsProcessed: 0, itemsFailed: 0 });

    const cutoff = 1050;
    expect(await dao.deleteOlderThan(cutoff, 2)).toBe(2);
    expect(await dao.deleteOlderThan(cutoff, 2)).toBe(1);
    expect(await dao.deleteOlderThan(cutoff, 2)).toBe(0);
    expect(await dao.getById(stuck)).not.toBeNull();
    expect(await dao.getById(recent)).not.toBeNull();
  });

  it('returns unparseable details as the raw string', async () => {
    const { dao, db } = runsDao();
    const id = await dao.startRun({ taskType: 'x' });
    db.exec(`UPDATE background_task_runs SET details = 'not json' WHERE run_id = '${id}'`);
    expect((await dao.getById(id))?.details).toBe('not json');
  });

  it('works on an AWS-shaped table after the application_id upgrade', async () => {
    const db = sqliteD1();
    db.exec(BACKGROUND_TASK_RUNS_SCHEMA.replace('  application_id TEXT,\n', '').split('CREATE INDEX', 1)[0] ?? '');
    db.exec(BACKGROUND_TASK_RUNS_ADD_APPLICATION_ID);
    const dao = new BackgroundTaskRunDAO(db);
    const id = await dao.startRun({ taskType: 'x', applicationId: 'a' });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect((await dao.getById(id))?.applicationId).toBe('a');
  });

  it('charges every statement to the injected meter', async () => {
    const db = sqliteD1();
    db.exec(BACKGROUND_TASK_RUNS_SCHEMA);
    const meter = new SubrequestCounter(10);
    const dao = new BackgroundTaskRunDAO(db, meter);
    await dao.startRun({ taskType: 'x' });
    await dao.listRuns();
    expect(meter.spent).toBe(2);
  });
});

class SecretDAO extends EncryptedDAO {
  public async put(id: string, value: unknown): Promise<void> {
    const envelope = await this.sealJson(value);
    await this.run('INSERT INTO secrets (id, ciphertext, iv) VALUES (?, ?, ?)', [id, envelope.ciphertext, envelope.iv]);
  }
  public async get<T>(id: string): Promise<T | null> {
    const row = await this.findRowById<{ ciphertext: string; iv: string }>('secrets', id, { columns: ['ciphertext', 'iv'] });
    return row ? this.openJson<T>(row) : null;
  }
  public key(): string {
    return this.masterKey;
  }
  public raw(envelope: EncryptedEnvelope): Promise<string> {
    return this.open(envelope);
  }
}

function secrets(): ReturnType<typeof sqliteD1> {
  const db = sqliteD1();
  db.exec('CREATE TABLE secrets (id TEXT PRIMARY KEY, ciphertext TEXT NOT NULL, iv TEXT NOT NULL)');
  return db;
}

describe('EncryptedDAO', () => {
  it('seals under the first key and opens round-trip', async () => {
    const dao = new SecretDAO(secrets(), KEY_A);
    await dao.put('s1', { token: 't' });
    expect(await dao.get('s1')).toEqual({ token: 't' });
    expect(await dao.get('missing')).toBeNull();
    expect(dao.key()).toBe(KEY_A);
  });

  it('opens rows written under a fallback key and writes under the first', async () => {
    const db = secrets();
    await new SecretDAO(db, KEY_B).put('old', 'legacy');
    const rotated = new SecretDAO(db, [KEY_A, KEY_B]);
    expect(await rotated.get('old')).toBe('legacy');
    await rotated.put('new', 'fresh');
    // Written under KEY_A only: a DAO holding just KEY_B cannot read it.
    await expect(new SecretDAO(db, KEY_B).get('new')).rejects.toBeInstanceOf(AesGcmKeyError);
  });

  it('fails closed on a wrong key and refuses an empty key list', async () => {
    const envelope = await encryptSecret('x', KEY_B);
    await expect(new SecretDAO(secrets(), KEY_A).raw(envelope)).rejects.toBeInstanceOf(AesGcmKeyError);
    expect(() => new SecretDAO(secrets(), [])).toThrow(AesGcmKeyError);
  });
});

class Rows extends BaseDAO {
  public find<T>(id: string | number, options?: { idColumn?: string; columns?: readonly string[] }): Promise<T | null> {
    return this.findRowById<T>('items', id, options);
  }
  public prune(cutoff: number, limit: number, extraCondition?: string): Promise<number> {
    return this.deleteRowsOlderThan('items', 'created_at', cutoff, limit, extraCondition === undefined ? {} : { extraCondition });
  }
  public findIn(table: string): Promise<unknown> {
    return this.findRowById(table, 1);
  }
}

describe('BaseDAO.findRowById / deleteRowsOlderThan', () => {
  function rows(meter = new SubrequestCounter(100)): { dao: Rows; meter: SubrequestCounter } {
    const db = sqliteD1();
    db.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, slug TEXT, created_at INTEGER, kept INTEGER);
      INSERT INTO items VALUES (1, 'a', 10, 0), (2, 'b', 20, 1), (3, 'c', 30, 0), (4, 'd', 99, 0);`);
    return { dao: new Rows(db, meter), meter };
  }

  it('reads one row by key, with an optional projection and key column', async () => {
    const { dao, meter } = rows();
    expect(await dao.find(2)).toEqual({ id: 2, slug: 'b', created_at: 20, kept: 1 });
    expect(await dao.find('c', { idColumn: 'slug', columns: ['id'] })).toEqual({ id: 3 });
    expect(await dao.find(42)).toBeNull();
    expect(meter.spent).toBe(3);
  });

  it('refuses unsafe identifiers before any SQL runs', async () => {
    const { dao, meter } = rows();
    await expect(dao.findIn('items; DROP TABLE items')).rejects.toThrow(/Unsafe SQL identifier for table/);
    await expect(dao.find(1, { columns: ['id', 'slug FROM x --'] })).rejects.toThrow(/column/);
    await expect(dao.find(1, { idColumn: '1id' })).rejects.toThrow(/idColumn/);
    expect(meter.spent).toBe(0);
  });

  it('deletes oldest-first in bounded batches, honouring a trusted extra condition', async () => {
    const { dao } = rows();
    expect(await dao.prune(50, 10, 'kept = 0')).toBe(2);
    expect(await dao.find(2)).not.toBeNull();
    expect(await dao.prune(50, 10)).toBe(1);
    expect(await dao.find(4)).not.toBeNull();
  });
});
