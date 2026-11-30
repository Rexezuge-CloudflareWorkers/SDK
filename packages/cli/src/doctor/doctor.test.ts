import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conformantFiles, linkIn, makeRepo, withoutFiles } from '../../test-support/fixture.ts';
import { BUILTIN_CHECKS } from './registry.ts';
import { runDoctor, scoreOf } from './run.ts';
import type { Finding } from './types.ts';

async function failing(files: Record<string, string>, symlink = true): Promise<string[]> {
  const root = makeRepo(files);
  if (symlink) linkIn(root, 'CLAUDE.md', 'AGENTS.md');
  const report = await runDoctor(root);
  return report.findings.filter((finding) => finding.status === 'fail').map((finding) => finding.id);
}

describe('doctor', () => {
  it('scores a conformant repo 100 with every check passing or skipped', async () => {
    const root = makeRepo(conformantFiles());
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    const report = await runDoctor(root);
    expect(report.findings.filter((finding) => finding.status === 'fail')).toEqual([]);
    expect(report.score).toBe(100);
    expect(report.findings.length).toBeGreaterThanOrEqual(BUILTIN_CHECKS.length);
  });

  it('gives every built-in check an id, a fix hint and a severity', () => {
    const ids = BUILTIN_CHECKS.map((check) => check.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const check of BUILTIN_CHECKS) {
      expect(check.id).toMatch(/^[a-z-]+\.[a-z0-9-]+$/);
      expect(check.fix).not.toBe('');
      expect(['error', 'warn']).toContain(check.severity);
    }
  });

  it('flags a missing or invalid manifest', async () => {
    const rest = withoutFiles(conformantFiles(), ['.rexezuge.jsonc']);
    expect(await failing(rest)).toContain('manifest.valid');
    expect(await failing({ ...rest, '.rexezuge.jsonc': '{ "name": 1 }' })).toContain('manifest.valid');
  });

  it('flags catalog problems: missing entry, override pin, a range instead of catalog:', async () => {
    const base = conformantFiles();
    const missing = await failing({
      ...base,
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n\ncatalog:\n  '@rexezuge/tooling': ^1.11.0\n",
    });
    expect(missing).toContain('catalog.present');
    const pinned = await failing({
      ...base,
      'pnpm-workspace.yaml': `${base['pnpm-workspace.yaml']}\noverrides:\n  '@rexezuge/http': 1.9.0\n`,
    });
    expect(pinned).toContain('catalog.no-overrides');
    const range = await failing({ ...base, 'apps/api/package.json': JSON.stringify({ dependencies: { '@rexezuge/http': '^1.9.0' } }) });
    expect(range).toContain('catalog.protocol');
  });

  it('flags a lockfile that holds two versions of a kit package', async () => {
    const lock = "packages:\n\n  '@rexezuge/http@1.10.0':\n    resolution: {}\n\n  '@rexezuge/http@1.11.0':\n    resolution: {}\n";
    expect(await failing({ ...conformantFiles(), 'pnpm-lock.yaml': lock })).toContain('lockfile.single-version');
    const lockstep = "packages:\n\n  '@rexezuge/http@1.11.0':\n    resolution: {}\n\n  '@rexezuge/errors@1.10.0':\n    resolution: {}\n";
    expect(await failing({ ...conformantFiles(), 'pnpm-lock.yaml': lockstep })).toContain('lockfile.single-version');
    const single = "packages:\n\n  '@rexezuge/http@1.11.0(zod@4.0.0)':\n    resolution: {}\n";
    expect(await failing({ ...conformantFiles(), 'pnpm-lock.yaml': single })).not.toContain('lockfile.single-version');
  });

  it('warns when the catalog pins an SDK older than the CLI', async () => {
    const old = conformantFiles('1.2.0');
    expect(await failing(old)).toContain('sdk.current');
    expect(await failing(conformantFiles('99.0.0'))).not.toContain('sdk.current');
  });

  it('detects vendored copies by path and content, and accepts files that delegate to the kit', async () => {
    const vendored = {
      ...conformantFiles(),
      'scripts/lib/wrangler-config/patches.ts': 'export const x = 1;',
      'scripts/backup/naming.ts': 'export const y = 1;',
      'scripts/backup/upload-s3.ts': 'export const stays = 1;',
      'scripts/check-god-files.mjs': 'process.exit(0)',
      'test/mocks/cloudflare-workers.ts': 'export class DurableObject {}',
      'functions/[[path]].ts': 'export const onRequest = () => new Response()',
      'apps/web/src/hooks/useCurrentUser.ts': 'export function useCurrentUser() {}',
      'apps/web/src/i18n.ts': "import i18next from 'i18next';",
      'apps/background/src/CronTasksWorker.ts': 'export class CronTasksWorker {}',
      'packages/runtime/src/Logger.ts': 'export class Logger {}',
    };
    const found = await failing(vendored);
    expect(found).toEqual(
      expect.arrayContaining([
        'vendored.wrangler-config',
        'vendored.backup',
        'vendored.god-files',
        'vendored.cloudflare-workers-mock',
        'vendored.pages-function',
        'vendored.use-current-user',
        'vendored.spa-i18n',
        'vendored.cron-worker',
        'vendored.logger',
      ]),
    );
    const root = makeRepo(vendored);
    const backup = (await runDoctor(root)).findings.find((finding) => finding.id === 'vendored.backup');
    expect(backup?.details).toEqual(['scripts/backup/naming.ts']); // upload-s3 is the repo's own destination code

    const delegating = {
      ...conformantFiles(),
      'test/mocks/cloudflare-workers.ts': "export * from '@rexezuge/testing/cloudflare-workers';",
      'functions/[[path]].ts': "export { onRequest } from '@rexezuge/tooling/pages-proxy';",
      'apps/web/src/i18n.ts': "import { createSpaI18n } from '@rexezuge/web/i18n';",
      'apps/background/src/CronTasksWorker.ts': 'export class CronTasksWorker extends CronTasksDurableObject<Env> {}',
    };
    expect((await failing(delegating)).filter((id) => id.startsWith('vendored.'))).toEqual([]);
  });

  it('flags config files that are not presets', async () => {
    const base = conformantFiles();
    expect(await failing({ ...base, 'eslint.config.mjs': 'export default [];' })).toContain('presets.eslint');
    expect(await failing({ ...base, 'vitest.config.mts': 'export default {};' })).toContain('presets.vitest');
    expect(await failing({ ...base, 'tsconfig.json': '{ "compilerOptions": {} }' })).toContain('presets.tsconfig');
    expect(await failing({ ...base, 'apps/api/tsconfig.json': '{ "extends": "../../tsconfig.json" }' })).toContain('presets.tsconfig');
    expect(await failing({ ...base, '.prettierrc': '{}' })).toContain('presets.prettier');
    expect(await failing({ ...base, 'package.json': JSON.stringify({ scripts: {} }) })).toContain('presets.prettier');
    expect(await failing({ ...base, 'apps/web/vite.config.ts': 'export default {};' })).toContain('presets.vite');
    expect(await failing({ ...base, 'apps/web/vite.config.ts': 'defineWebViteConfig({})' })).not.toContain('presets.vite');
    const noEslint = withoutFiles(base, ['eslint.config.mjs']);
    expect(await failing(noEslint)).toContain('presets.eslint');
  });

  it('flags workflows that are not callers, and a repo with none', async () => {
    const base = conformantFiles();
    expect(await failing({ ...base, '.github/workflows/ci.yml': 'name: CI\njobs:\n  build:\n    runs-on: ubuntu-latest\n' })).toContain(
      'workflows.callers',
    );
    const none = withoutFiles(base, ['.github/workflows/ci.yml', '.github/workflows/backup-main.yml']);
    expect(await failing(none)).toContain('workflows.callers');
  });

  it('flags missing required files and the CLAUDE.md symlink', async () => {
    const rest = withoutFiles(conformantFiles(), ['LICENSE', '.editorconfig', 'AGENTS.md', '.nvmrc', 'migrations/migrations.lock.json']);
    const ids = await failing({ ...rest, 'package.json': JSON.stringify({ prettier: '@rexezuge/tooling/prettier' }) }, false);
    expect(ids).toEqual(
      expect.arrayContaining([
        'files.license',
        'files.editorconfig',
        'files.agents',
        'files.claude-symlink',
        'files.node-version',
        'files.migrations-lock',
        'scripts.canonical',
      ]),
    );
    const root = makeRepo({ ...conformantFiles(), 'CLAUDE.md': 'a regular file' });
    const finding = (await runDoctor(root)).findings.find((entry) => entry.id === 'files.claude-symlink');
    expect(finding?.status).toBe('fail');
    linkIn(root, 'other.md', 'elsewhere');
  });

  it('skips the migrations lock check without D1, and accepts engines.node instead of .nvmrc', async () => {
    const files = conformantFiles();
    delete (files as Record<string, string | undefined>)['migrations/migrations.lock.json'];
    delete (files as Record<string, string | undefined>)['.nvmrc'];
    files['.rexezuge.jsonc'] = JSON.stringify({ name: 'demo', scope: '@demo' });
    const root = makeRepo(files);
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    const report = await runDoctor(root);
    expect(report.findings.find((finding) => finding.id === 'files.migrations-lock')?.status).toBe('skipped');
    expect(report.score).toBe(100);
  });

  it('weights errors 3 and warnings 1, and floors the score', () => {
    const finding = (severity: 'error' | 'warn', status: Finding['status']): Finding => ({
      id: 'x.y',
      severity,
      status,
      title: '',
      message: '',
      fix: '',
      autoFixable: false,
      details: [],
    });
    expect(scoreOf([])).toBe(100);
    expect(scoreOf([finding('error', 'pass'), finding('warn', 'fail')])).toBe(75);
    expect(scoreOf([finding('error', 'fail'), finding('warn', 'pass'), finding('warn', 'skipped'), finding('warn', 'disabled')])).toBe(25);
    expect(scoreOf(Array.from({ length: 7 }, () => finding('warn', 'pass')).concat(finding('error', 'fail')))).toBe(70);
  });

  it('survives an unreadable package.json', async () => {
    const root = makeRepo(conformantFiles());
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    writeFileSync(path.join(root, 'apps/api/package.json'), '{ nope');
    expect((await runDoctor(root)).findings.length).toBeGreaterThan(0);
  });
});

describe('doctor: legacy binding names', () => {
  const files = (features: object, extensions?: object): Record<string, string> => ({
    ...conformantFiles(),
    '.rexezuge.jsonc': JSON.stringify({ name: 'demo', scope: '@demo', features, ...(extensions && { extensions }) }),
  });
  const legacyD1 = { d1: { binding: 'AccessBridgeDB', database: 'demo', legacyName: true, reason: 'deployed under this name' } };

  it('passes a repo whose bindings are all UPPER_SNAKE', async () => {
    const report = await runDoctor(
      (() => {
        const root = makeRepo(conformantFiles());
        linkIn(root, 'CLAUDE.md', 'AGENTS.md');
        return root;
      })(),
    );
    expect(report.findings.find((finding) => finding.id === 'manifest.legacy-bindings')?.status).toBe('pass');
  });

  it('reports a legacy D1 or KV binding as a WARN with its reason, and keeps the manifest valid', async () => {
    const root = makeRepo(
      files({ ...legacyD1, kv: { bindings: ['AccessBridgeKV'], legacyBindings: { AccessBridgeKV: 'predates the rule' } } }),
    );
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    const report = await runDoctor(root);
    const finding = report.findings.find((entry) => entry.id === 'manifest.legacy-bindings');
    expect(finding).toMatchObject({ status: 'fail', severity: 'warn' });
    expect(finding?.details).toEqual([
      'features.d1.binding AccessBridgeDB: deployed under this name',
      'features.kv.bindings AccessBridgeKV: predates the rule',
    ]);
    expect(report.findings.find((entry) => entry.id === 'manifest.valid')?.status).toBe('pass');
    expect(report.errors).toBe(0);
    expect(report.warnings).toBe(1);
  });

  it('is silenced by a disable that carries a reason, and the ERROR gate is never involved', async () => {
    const root = makeRepo(
      files(legacyD1, {
        doctor: { disable: [{ id: 'manifest.legacy-bindings', reason: 'a rename is a prod outage; revisit at the next window' }] },
      }),
    );
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    const report = await runDoctor(root);
    expect(report.findings.find((entry) => entry.id === 'manifest.legacy-bindings')).toMatchObject({
      status: 'disabled',
      reason: 'a rename is a prod outage; revisit at the next window',
    });
    expect(report.score).toBe(100);
    const blank = makeRepo(files(legacyD1, { doctor: { disable: [{ id: 'manifest.legacy-bindings', reason: ' ' }] } }));
    linkIn(blank, 'CLAUDE.md', 'AGENTS.md');
    expect((await runDoctor(blank)).findings.find((entry) => entry.id === 'doctor.config')?.status).toBe('fail');
  });

  it('skips a manifest with no features', async () => {
    const root = makeRepo({ ...conformantFiles(), '.rexezuge.jsonc': JSON.stringify({ name: 'demo', scope: '@demo' }) });
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    expect((await runDoctor(root)).findings.find((entry) => entry.id === 'manifest.legacy-bindings')?.status).toBe('skipped');
  });
});
