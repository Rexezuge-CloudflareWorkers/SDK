import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { conformantFiles, linkIn, makeRepo, withoutFiles } from '../test-support/fixture.ts';
import { run } from './cli.ts';
import { memoryIo } from './io.ts';
import { CLI_VERSION } from './version.ts';

async function invoke(args: string[], deps?: Parameters<typeof run>[2]): Promise<{ code: number; out: string; err: string }> {
  const io = memoryIo();
  const code = await run(args, io, deps);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
}

describe('rexezuge command line', () => {
  it('prints help (exit 0 when asked, 1 when no command), the version, and rejects unknown input', async () => {
    expect((await invoke(['--help'])).out).toContain('Commands:');
    expect((await invoke(['doctor', '--help'])).code).toBe(0);
    expect((await invoke([])).code).toBe(1);
    expect((await invoke(['--version'])).out).toBe(CLI_VERSION);
    const unknown = await invoke(['frobnicate']);
    expect(unknown).toMatchObject({ code: 1 });
    expect(unknown.err).toContain('unknown command: frobnicate');
    const flag = await invoke(['doctor', '--wrte']);
    expect(flag.code).toBe(1);
    expect(flag.err).toContain('--wrte');
  });

  it('doctor prints a report and exits 1 on an ERROR; --json is parseable; --strict fails on a warning', async () => {
    const bad = makeRepo({ 'package.json': '{}' });
    const human = await invoke(['doctor', '--cwd', bad]);
    expect(human.code).toBe(1);
    expect(human.out).toContain('Score:');
    expect(human.out).toContain('FAIL ERROR manifest.valid');
    expect(human.out).toContain('[auto-fixable: rexezuge sync --write]');
    const report = JSON.parse((await invoke(['doctor', '--json', '--cwd', bad])).out) as { score: number; findings: unknown[] };
    expect(report.score).toBeLessThan(100);

    const good = makeRepo(conformantFiles());
    linkIn(good, 'CLAUDE.md', 'AGENTS.md');
    expect((await invoke(['doctor', '--cwd', good])).code).toBe(0);
    const warned = makeRepo({ ...conformantFiles('1.0.0') });
    linkIn(warned, 'CLAUDE.md', 'AGENTS.md');
    expect((await invoke(['doctor', '--cwd', warned])).code).toBe(0);
    expect((await invoke(['doctor', '--strict', '--cwd', warned])).code).toBe(1);
  });

  it('sync dry-runs by default and prints a summary; --json carries both scores', async () => {
    const root = makeRepo({
      ...conformantFiles(),
      '.nvmrc': '20\n',
      'package.json': JSON.stringify({ prettier: '@rexezuge/tooling/prettier', scripts: {} }),
    });
    const dry = await invoke(['sync', '--cwd', root]);
    expect(dry.out).toContain('dry run');
    expect(dry.out).toContain('M .nvmrc');
    expect(readFileSync(path.join(root, '.nvmrc'), 'utf8')).toBe('20\n');
    const written = JSON.parse((await invoke(['sync', '--write', '--json', '--cwd', root])).out) as { before: number; after: number };
    expect(written.after).toBeGreaterThan(written.before);
    expect((await invoke(['sync', '--write', '--cwd', root])).out).toContain('nothing to change');
    const stuck = makeRepo({ ...conformantFiles(), 'functions/[[path]].ts': 'export const onRequest = 1;' });
    const result = await invoke(['sync', '--cwd', stuck]);
    expect(result.code).toBe(1);
    expect(result.out).toContain('needs a human');
  });

  it('migrations verify/lock work on the manifest directory, as text and JSON', async () => {
    const unlocked = withoutFiles(conformantFiles(), ['migrations/migrations.lock.json']);
    const root = makeRepo({ ...unlocked, 'migrations/0002_more.sql': 'ALTER TABLE t ADD COLUMN x TEXT;\n' });
    const locked = await invoke(['migrations', 'lock', '--cwd', root]);
    expect(locked).toMatchObject({ code: 0 });
    expect(existsSync(path.join(root, 'migrations/migrations.lock.json'))).toBe(true);
    expect((await invoke(['migrations', 'verify', '--cwd', root])).out).toContain('passed');
    writeFileSync(path.join(root, 'migrations/0002_more.sql'), 'ALTER TABLE t ADD COLUMN y TEXT;\n');
    const failed = await invoke(['migrations', 'verify', '--cwd', root]);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain('changed after locking');
    const json = JSON.parse((await invoke(['migrations', 'verify', '--json', '--cwd', root])).out) as { ok: boolean; problems: string[] };
    expect(json.ok).toBe(false);
    expect(json.problems.length).toBe(1);
    expect((await invoke(['migrations', 'lock', '--cwd', root])).code).toBe(1);
    expect((await invoke(['migrations', 'bogus', '--cwd', root])).err).toContain('usage');
    expect((await invoke(['migrations', 'verify', '--dir', 'elsewhere', '--cwd', root])).code).toBe(1);
  });

  it('migrations lock upgrades a legacy map-format lock and verify points at lock', async () => {
    const digest = createHash('sha256').update('CREATE TABLE t (id TEXT);\n', 'utf8').digest('hex');
    const root = makeRepo({
      ...withoutFiles(conformantFiles(), ['migrations/migrations.lock.json']),
      'migrations/migrations.lock.json': JSON.stringify({ version: 1, migrations: { '0001_init.sql': `sha256:${digest}` } }),
    });
    const verified = await invoke(['migrations', 'verify', '--cwd', root]);
    expect(verified.code).toBe(1);
    expect(verified.err).toContain('rexezuge migrations lock');
    expect(verified.err).not.toContain('is not a function');
    const locked = await invoke(['migrations', 'lock', '--cwd', root]);
    expect(locked.out).toContain('upgraded the legacy map-format lock');
    const lock = JSON.parse(readFileSync(path.join(root, 'migrations/migrations.lock.json'), 'utf8')) as { migrations: unknown };
    expect(Array.isArray(lock.migrations)).toBe(true);
  });

  it('migrations add-identity writes the next numbered identity migration', async () => {
    const fresh = makeRepo({
      'migrations/0001_init.sql': 'CREATE TABLE notes (id TEXT);\n',
      'migrations/0002_more.sql': 'ALTER TABLE notes ADD COLUMN body TEXT;\n',
    });
    const dry = await invoke(['migrations', 'add-identity', '--dry-run', '--json', '--cwd', fresh]);
    expect(JSON.parse(dry.out)).toMatchObject({ ok: true, action: 'dry-run', mode: 'fresh', file: '0003_user_identity.sql' });
    expect(existsSync(path.join(fresh, 'migrations/0003_user_identity.sql'))).toBe(false);
    const written = await invoke(['migrations', 'add-identity', '--cwd', fresh]);
    expect(written.out).toContain('0003_user_identity.sql');
    expect(readFileSync(path.join(fresh, 'migrations/0003_user_identity.sql'), 'utf8')).toContain('CREATE TABLE IF NOT EXISTS user_emails');
    const again = await invoke(['migrations', 'add-identity', '--cwd', fresh]);
    expect(again.code).toBe(1);
    expect(again.err).toContain('already');
  });

  it('add-identity picks the upgrade for a legacy users table, and refuses a repo that has identity tables', async () => {
    const legacy = makeRepo({ 'migrations/0001_init.sql': 'CREATE TABLE users (email TEXT PRIMARY KEY);\n' });
    expect(JSON.parse((await invoke(['migrations', 'add-identity', '--json', '--dry-run', '--cwd', legacy])).out)).toMatchObject({
      mode: 'upgrade',
      file: '0002_user_identity.sql',
    });
    const upgraded = await invoke(['migrations', 'add-identity', '--cwd', legacy]);
    expect(upgraded.code).toBe(0);
    expect(readFileSync(path.join(legacy, 'migrations/0002_user_identity.sql'), 'utf8')).toContain('ADD COLUMN current_email');

    const applied = makeRepo({
      'migrations/0001_init.sql':
        'CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, current_email TEXT);\nCREATE TABLE user_emails (email TEXT PRIMARY KEY);\n',
    });
    const refused = await invoke(['migrations', 'add-identity', '--json', '--cwd', applied]);
    expect(refused.code).toBe(1);
    expect(JSON.parse(refused.out)).toMatchObject({ ok: false, action: 'refuse' });
    const handWritten = makeRepo({ 'migrations/0011_user_identity.sql': '-- whatever\n' });
    expect((await invoke(['migrations', 'add-identity', '--cwd', handWritten])).err).toContain('0011_user_identity.sql');
    const upgradeApplied = makeRepo({ 'migrations/0004_x.sql': 'ALTER TABLE users ADD COLUMN current_email TEXT;\n' });
    expect((await invoke(['migrations', 'add-identity', '--cwd', upgradeApplied])).code).toBe(1);
    const empty = makeRepo({ 'README.md': 'x' });
    expect(JSON.parse((await invoke(['migrations', 'add-identity', '--json', '--dry-run', '--cwd', empty])).out)).toMatchObject({
      file: '0001_user_identity.sql',
    });
  });

  it('spa-shell ensure writes the stub once; verify rejects it', async () => {
    const root = makeRepo({ 'package.json': '{}' });
    expect((await invoke(['spa-shell', 'ensure', '--cwd', root])).out).toContain('created stub');
    expect((await invoke(['spa-shell', 'ensure', '--cwd', root])).out).toContain('already present');
    expect(JSON.parse((await invoke(['spa-shell', 'ensure', '--json', '--cwd', root])).out)).toMatchObject({ created: false });
    const verify = await invoke(['spa-shell', 'verify', '--cwd', root]);
    expect(verify.code).toBe(1);
    expect(verify.err).toContain('SPA shell check failed');
    expect(JSON.parse((await invoke(['spa-shell', 'verify', '--json', '--cwd', root])).out).ok).toBe(false);
    expect((await invoke(['spa-shell', 'wat', '--cwd', root])).err).toContain('usage: rexezuge spa-shell');

    const built = makeRepo({
      'apps/web/dist/index.html': `<html><script src="/assets/a.js"></script>${'x'.repeat(300)}</html>`,
      'apps/web/dist/assets/a.js': '',
      'apps/api/src/generated/spa-shell.ts': `export const SPA_HTML: string = ${JSON.stringify(`<html><script src="/assets/a.js"></script>${'x'.repeat(300)}</html>`)};\n`,
    });
    expect((await invoke(['spa-shell', 'verify', '--cwd', built])).out).toContain('passed');
  });

  it('god-files reports, honours --fail-on-hard, the allowlist and the manifest limits', async () => {
    const big = Array.from({ length: 350 }, (_, index) => `const a${index} = ${index};`).join('\n');
    const huge = Array.from({ length: 450 }, (_, index) => `const b${index} = ${index};`).join('\n');
    const root = makeRepo({ 'src/big.ts': big, 'src/huge.ts': huge, 'src/ok.ts': 'export {};\n' });
    const warnOnly = await invoke(['god-files', '--cwd', root]);
    expect(warnOnly.code).toBe(0);
    expect(warnOnly.out).toContain('CRITICAL 450 src/huge.ts');
    expect(warnOnly.out).toContain('WARN 350 src/big.ts');
    expect((await invoke(['god-files', '--fail-on-hard', '--cwd', root])).code).toBe(1);
    writeFileSync(path.join(root, 'allow.json'), JSON.stringify(['src/huge.ts']));
    const allowed = await invoke(['god-files', '--fail-on-hard', '--allowlist', 'allow.json', '--json', '--cwd', root]);
    expect(allowed.code).toBe(0);
    expect(JSON.parse(allowed.out)).toMatchObject({ ok: true, allowlisted: [{ file: 'src/huge.ts' }] });
    expect((await invoke(['god-files', 'extra', '--cwd', root])).code).toBe(1);
  });

  it('god-files --ratchet migrates a plain allowlist, then fails a listed file that grows', async () => {
    const lines = (count: number): string => Array.from({ length: count }, (_, index) => `const a${index} = ${index};`).join('\n');
    const root = makeRepo({ 'src/big.ts': lines(350), 'src/shrunk.ts': lines(320) });
    writeFileSync(path.join(root, 'allow.json'), JSON.stringify(['src/big.ts', 'src/shrunk.ts']));
    const migrated = await invoke(['god-files', '--ratchet', '--allowlist', 'allow.json', '--cwd', root]);
    expect(migrated.code).toBe(0);
    expect(migrated.out).toContain('Allowlist ratcheted');
    const file = path.join(root, 'allow.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toStrictEqual([
      { file: 'src/big.ts', lines: 350 },
      { file: 'src/shrunk.ts', lines: 320 },
    ]);
    // Grow one, shrink the other under the soft limit.
    writeFileSync(path.join(root, 'src/big.ts'), lines(360));
    writeFileSync(path.join(root, 'src/shrunk.ts'), lines(10));
    const grown = await invoke(['god-files', '--allowlist', 'allow.json', '--cwd', root]);
    expect(grown.code).toBe(1);
    expect(grown.out).toContain('GROWN 360 > 350 src/big.ts');
    expect(grown.out).toContain('REMOVABLE src/shrunk.ts');
    // `--update` drops the removable entry but never raises the grown file's record.
    const updated = await invoke(['god-files', '--update', '--allowlist', 'allow.json', '--json', '--cwd', root]);
    expect(updated.code).toBe(1);
    expect(JSON.parse(updated.out).ratchet.updated).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toStrictEqual([{ file: 'src/big.ts', lines: 350 }]);
  });

  it('locales validate checks bundle parity and reports as JSON', async () => {
    const root = makeRepo({
      'apps/web/src/locales/en/translation.json': JSON.stringify({ a: 'One', b: 'Two {{x}}' }),
      'apps/web/src/locales/de/translation.json': JSON.stringify({ a: 'Eins' }),
    });
    const failed = await invoke(['locales', 'validate', '--cwd', root]);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain('de');
    expect(JSON.parse((await invoke(['locales', 'validate', '--json', '--cwd', root])).out).ok).toBe(false);
    writeFileSync(path.join(root, 'apps/web/src/locales/de/translation.json'), JSON.stringify({ a: 'Eins', b: 'Zwei {{x}}' }));
    const ok = await invoke(['locales', 'validate', '--cwd', root]);
    expect(ok.out).toContain('Locale validation passed');
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'src/App.tsx'), "t('a'); t('missing');\n");
    const called = await invoke(['locales', 'validate', '--call-sites', 'src', '--cwd', root]);
    expect(called.err + called.out).toContain('missing');
    expect((await invoke(['locales', 'validate', '--shape', 'x', '--cwd', root])).err).toContain('--shape');
    expect((await invoke(['locales', 'oops', '--cwd', root])).err).toContain('usage');
    const tags = await invoke(['locales', 'validate', '--tags', 'absent.ts', '--cwd', root]);
    expect(tags.code).toBe(0);
  });

  it('prepare-wrangler and init-secrets run the tooling mains from the repo directory', async () => {
    const root = makeRepo({ 'package.json': '{}' });
    const cwd = process.cwd();
    const seen: string[] = [];
    const prepare = vi.fn((_options?: { check?: boolean }) => seen.push(process.cwd()));
    const init = vi.fn(() => {
      seen.push(process.cwd());
      return Promise.resolve();
    });
    const loaders = { prepareWrangler: () => Promise.resolve(prepare), initSecrets: () => Promise.resolve(init) };
    try {
      expect((await invoke(['prepare-wrangler', '--cwd', root], { loaders })).code).toBe(0);
      expect(prepare).toHaveBeenLastCalledWith({ check: false });
      expect((await invoke(['prepare-wrangler', '--check', '--cwd', root], { loaders })).code).toBe(0);
      expect(prepare).toHaveBeenLastCalledWith({ check: true });
      seen.pop();
      expect((await invoke(['init-secrets', '--cwd', root], { loaders })).code).toBe(0);
      expect(seen.map((dir) => path.basename(dir))).toEqual([path.basename(root), path.basename(root)]);
      const failing = { ...loaders, initSecrets: () => Promise.resolve(() => Promise.reject(new Error('no wrangler.jsonc'))) };
      const failed = await invoke(['init-secrets', '--cwd', root], { loaders: failing });
      expect(failed.code).toBe(1);
      expect(failed.err).toContain('init-secrets failed: no wrangler.jsonc');
      expect((await invoke(['prepare-wrangler', 'extra'], { loaders })).code).toBe(1);
    } finally {
      process.chdir(cwd);
    }
  });
});
