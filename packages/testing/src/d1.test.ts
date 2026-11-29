import { describe, expect, it } from 'vitest';
import { createMemoryD1 } from './d1.ts';

describe('createMemoryD1', () => {
  it('answers an empty database for unprogrammed statements and records them', async () => {
    const db = createMemoryD1();
    expect(await db.prepare('SELECT 1').bind('a', 2).first()).toBeNull();
    expect(await db.prepare('SELECT 2').all()).toMatchObject({ success: true, results: [], meta: { changes: 0, rows_read: 0 } });
    expect(await db.prepare('DELETE FROM t').run()).toMatchObject({ success: true, meta: { changes: 0 } });
    expect(await db.prepare('SELECT 3').raw()).toEqual([]);
    expect(db.calls).toEqual([
      { sql: 'SELECT 1', params: ['a', 2], method: 'first' },
      { sql: 'SELECT 2', params: [], method: 'all' },
      { sql: 'DELETE FROM t', params: [], method: 'run' },
      { sql: 'SELECT 3', params: [], method: 'raw' },
    ]);
  });

  it('bind returns the statement, as the real builder does', () => {
    const statement = createMemoryD1().prepare('SELECT ?');
    expect(statement.bind(1)).toBe(statement);
  });

  it('serves programmed rows through first, all, raw and a column read', async () => {
    const db = createMemoryD1().when(/FROM users/, {
      rows: [
        { id: 'u1', name: 'Ada' },
        { id: 'u2', name: 'Bo' },
      ],
    });
    expect(await db.prepare('SELECT * FROM users').first()).toEqual({ id: 'u1', name: 'Ada' });
    expect(await db.prepare('SELECT * FROM users').first('name')).toBe('Ada');
    expect((await db.prepare('SELECT * FROM users').all()).results).toHaveLength(2);
    expect(await db.prepare('SELECT * FROM users').raw()).toEqual([
      ['u1', 'Ada'],
      ['u2', 'Bo'],
    ]);
    expect(await createMemoryD1().when('x', { first: null }).prepare('SELECT x').first('name')).toBeNull();
  });

  it('lets the most recent matching rule win, and a once-rule fall through', async () => {
    const db = createMemoryD1()
      .when('t', { rows: [{ v: 'old' }] })
      .when('t', { rows: [{ v: 'new' }], once: true });
    expect(await db.prepare('SELECT t').first('v')).toBe('new');
    expect(await db.prepare('SELECT t').first('v')).toBe('old');
  });

  it('computes answers from the call, with string, regex and predicate matchers', async () => {
    const db = createMemoryD1()
      .when('FROM t', { first: (call) => ({ echoed: call.params[0] ?? null }), rows: (call) => [{ n: call.params.length }] })
      .when((call) => call.params[0] === 'admin', { first: { role: 'admin' } });
    expect(await db.prepare('SELECT FROM t').bind('x').first()).toEqual({ echoed: 'x' });
    expect(await db.prepare('SELECT FROM t').bind('x', 'y').all()).toMatchObject({ results: [{ n: 2 }] });
    expect(await db.prepare('SELECT FROM t').bind('admin').first()).toEqual({ role: 'admin' });
  });

  it('reports writes: changes, last row id, and success false for a failed write', async () => {
    const db = createMemoryD1()
      .when(/^INSERT/, { changes: 1, lastRowId: 7 })
      .when(/^UPDATE/, { error: 'constraint failed' });
    expect(await db.prepare('INSERT INTO t').run()).toMatchObject({ success: true, meta: { changes: 1, last_row_id: 7, rows_written: 1 } });
    expect(await db.prepare('UPDATE t').run()).toMatchObject({ success: false, error: 'constraint failed', results: [] });
  });

  it('rejects when programmed to throw', async () => {
    const db = createMemoryD1().when('boom', { throws: new Error('D1_ERROR') });
    await expect(db.prepare('SELECT boom').first()).rejects.toThrow('D1_ERROR');
    expect(db.calls).toHaveLength(1);
  });

  it('records batches and exec, and sessions share the recorder', async () => {
    const db = createMemoryD1().when('B', { changes: 2 });
    const results = await db.batch([db.prepare('INSERT A').bind(1), db.prepare('INSERT B').bind(2)]);
    expect(results.map((result) => result.meta.changes)).toEqual([0, 2]);
    expect(db.batches).toEqual([
      [
        { sql: 'INSERT A', params: [1], method: 'run' },
        { sql: 'INSERT B', params: [2], method: 'run' },
      ],
    ]);
    await db.exec('CREATE TABLE t (id)');
    const session = db.withSession('bm-1');
    expect(session.getBookmark()).toBe('bm-1');
    expect(db.withSession().getBookmark()).toBe('bookmark-0');
    await session.prepare('SELECT s').first();
    expect(db.callsMatching('SELECT s')).toHaveLength(1);
  });

  it('records a batch even when a member throws, and reset clears everything', async () => {
    const db = createMemoryD1().when('bad', { throws: new Error('x') });
    await expect(async () => db.batch([db.prepare('bad')])).rejects.toThrow('x');
    expect(db.batches).toHaveLength(1);
    db.reset();
    expect(db.calls).toEqual([]);
    expect(db.batches).toEqual([]);
    expect(await db.prepare('bad').first()).toBeNull();
    expect(db.asD1<{ prepare: unknown }>().prepare).toBeTypeOf('function');
  });
});
