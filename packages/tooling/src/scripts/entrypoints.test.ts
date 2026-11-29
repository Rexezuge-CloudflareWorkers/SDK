import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main as ensureStub } from './ensure-spa-shell-stub.ts';
import { main as lockMigrations } from './migrations-lock.ts';
import { collectLocaleProblems } from './validate-locales.ts';
import { main as verifyShell } from './verify-spa-shell.ts';

const tmp = (): string => mkdtempSync(path.join(tmpdir(), 'tooling-scripts-'));

afterEach(() => vi.restoreAllMocks());

describe('script entrypoints export main(args)', () => {
  it('ensure-spa-shell-stub writes the stub once and exits 0', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const root = tmp();
    expect(ensureStub([root])).toBe(0);
    expect(existsSync(path.join(root, 'apps/api/src/generated/spa-shell.ts'))).toBe(true);
    expect(ensureStub([root])).toBe(0);
    expect(log.mock.calls.map(String)).toEqual([expect.stringContaining('created stub'), expect.stringContaining('already present')]);
  });

  it('verify-spa-shell rejects the stub with exit 1', () => {
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const error = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const root = tmp();
    ensureStub([root]);
    expect(verifyShell([root])).toBe(1);
    expect(error).toHaveBeenCalledWith('SPA shell check failed:');
  });

  it('migrations-lock records the files and exits 0', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const root = tmp();
    mkdirSync(path.join(root, 'migrations'));
    writeFileSync(path.join(root, 'migrations/0001_init.sql'), 'CREATE TABLE t (id TEXT);\n');
    expect(lockMigrations([path.join(root, 'migrations')])).toBe(0);
    expect(readFileSync(path.join(root, 'migrations/migrations.lock.json'), 'utf8')).toContain('0001_init.sql');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('1 migration(s) recorded'));
  });
});

describe('collectLocaleProblems', () => {
  it('returns the findings as data without printing', () => {
    const root = tmp();
    mkdirSync(path.join(root, 'en'));
    mkdirSync(path.join(root, 'de'));
    writeFileSync(path.join(root, 'en/translation.json'), JSON.stringify({ a: 'A', b: 'B' }));
    writeFileSync(path.join(root, 'de/translation.json'), JSON.stringify({ a: 'A' }));
    const { report, problems } = collectLocaleProblems({ dir: root });
    expect(report.locales).toContain('de');
    expect(problems.some((problem) => problem.locale === 'de')).toBe(true);
  });
});
