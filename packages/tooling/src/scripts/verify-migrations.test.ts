import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyMigrations, verifyMigrationsCli, LOCK_NAME } from './verify-migrations.ts';

function tempMigrations(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'migrations-'));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(root, name), content, 'utf8');
  }
  return root;
}

const ONE = 'CREATE TABLE users (id TEXT);';
const TWO = 'CREATE TABLE namespaces (user_id TEXT);';

describe('verifyMigrations', () => {
  it('passes a correctly named, locked set', () => {
    const root = tempMigrations({ '0001_init.sql': ONE, '0002_more.sql': TWO });
    verifyMigrations(root, { write: true });
    const report = verifyMigrations(root);
    expect(report.problems).toStrictEqual([]);
    expect(report.files).toStrictEqual(['0001_init.sql', '0002_more.sql']);
  });

  it('fails when the lock is missing', () => {
    const root = tempMigrations({ '0001_init.sql': ONE });
    const report = verifyMigrations(root);
    expect(report.problems[0]?.problem).toContain('missing');
  });

  it('fails when a migration changed after locking', () => {
    const root = tempMigrations({ '0001_init.sql': ONE });
    verifyMigrations(root, { write: true });
    writeFileSync(path.join(root, '0001_init.sql'), 'CREATE TABLE changed (id TEXT);', 'utf8');
    const report = verifyMigrations(root);
    expect(report.problems.map((problem) => problem.problem).join('\n')).toContain('changed after locking');
  });

  it('fails on a bad name or a gap in numbering', () => {
    const bad = tempMigrations({ 'users.sql': ONE });
    expect(
      verifyMigrations(bad)
        .problems.map((problem) => problem.problem)
        .join('\n'),
    ).toContain('does not match');

    const gap = tempMigrations({ '0001_init.sql': ONE, '0003_skipped.sql': TWO });
    expect(
      verifyMigrations(gap)
        .problems.map((problem) => problem.problem)
        .join('\n'),
    ).toContain('not contiguous');
  });

  it('fails when a locked migration no longer exists', async () => {
    const root = tempMigrations({ '0001_init.sql': ONE, '0002_more.sql': TWO });
    verifyMigrations(root, { write: true });
    const { rmSync } = await import('node:fs');
    rmSync(path.join(root, '0002_more.sql'));
    expect(
      verifyMigrations(root)
        .problems.map((problem) => problem.problem)
        .join('\n'),
    ).toContain('no longer exists');
  });

  it('writes a lock with per-file sha256 entries', () => {
    const root = tempMigrations({ '0001_init.sql': ONE });
    const report = verifyMigrations(root, { write: true });
    expect(report.problems).toStrictEqual([]);
    const lock = JSON.parse(readFileSync(path.join(root, LOCK_NAME), 'utf8')) as { migrations: { sha256: string }[] };
    expect(lock.migrations[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('CLI: verify fails unloked, --write fixes it, verify then passes', () => {
    const root = tempMigrations({ '0001_init.sql': ONE });
    expect(verifyMigrationsCli([root])).toBe(1);
    expect(verifyMigrationsCli([root, '--write'])).toBe(0);
    expect(verifyMigrationsCli([root])).toBe(0);
  });
});

describe('legacy map-format lock', () => {
  const digestOne = createHash('sha256').update(ONE, 'utf8').digest('hex');
  const digestTwo = createHash('sha256').update(TWO, 'utf8').digest('hex');
  function legacyRoot(prefix: string): string {
    const root = tempMigrations({ '0001_init.sql': ONE, '0002_more.sql': TWO });
    const map = { '0001_init.sql': `${prefix}${digestOne}`, '0002_more.sql': `${prefix}${digestTwo}` };
    writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ version: 1, migrations: map }, null, 2), 'utf8');
    return root;
  }

  it('verify fails with a message that names the fix instead of crashing', () => {
    const report = verifyMigrations(legacyRoot('sha256:'));
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]?.problem).toContain('legacy map format');
    expect(report.problems[0]?.problem).toContain('rexezuge migrations lock');
  });

  it.each(['sha256:', ''])('lock upgrades to the kit format and keeps every digest (prefix %j)', (prefix) => {
    const root = legacyRoot(prefix);
    const written = verifyMigrations(root, { write: true });
    expect(written.problems).toStrictEqual([]);
    const lock = JSON.parse(readFileSync(path.join(root, LOCK_NAME), 'utf8')) as { migrations: unknown };
    expect(lock.migrations).toStrictEqual([
      { name: '0001_init.sql', sha256: digestOne },
      { name: '0002_more.sql', sha256: digestTwo },
    ]);
    expect(verifyMigrations(root).problems).toStrictEqual([]);
  });

  it('lock does not re-bless a file that drifted under the legacy lock', () => {
    const root = legacyRoot('sha256:');
    writeFileSync(path.join(root, '0002_more.sql'), 'ALTER TABLE x ADD y;', 'utf8');
    verifyMigrations(root, { write: true });
    expect(
      verifyMigrations(root)
        .problems.map((p) => p.problem)
        .join('\n'),
    ).toContain('changed after locking');
  });

  it('rejects an unrecognised shape or a malformed digest rather than guessing', () => {
    const root = tempMigrations({ '0001_init.sql': ONE });
    writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ version: 1, migrations: { '0001_init.sql': 'nope' } }), 'utf8');
    expect(verifyMigrations(root, { write: true }).problems[0]?.problem).toContain('unrecognised shape');
    writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ version: 1, migrations: 7 }), 'utf8');
    expect(verifyMigrations(root).problems[0]?.problem).toContain('unrecognised shape');
  });
});
