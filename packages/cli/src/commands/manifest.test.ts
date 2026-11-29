import { describe, expect, it } from 'vitest';
import { makeRepo } from '../../test-support/fixture.ts';
import { run } from '../cli.ts';
import { memoryIo } from '../io.ts';

const invoke = async (args: string[]) => {
  const io = memoryIo();
  const code = await run(args, io);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
};

const FULL = JSON.stringify({
  name: 'demo',
  scope: '@demo',
  features: { d1: { binding: 'DB', database: 'demo-db' }, web: { pages: true, spaShell: true }, backupD1: true },
});

describe('rexezuge manifest', () => {
  it('prints the manifest and the plan the reusable workflows switch on', async () => {
    const root = makeRepo({
      '.rexezuge.jsonc': FULL,
      'package.json': JSON.stringify({ scripts: { 'test:integration': 'x' } }),
      'apps/web/src/locales/en.json': '{}',
    });
    const { code, out } = await invoke(['manifest', '--json', '--cwd', root]);
    expect(code).toBe(0);
    const { manifest, plan } = JSON.parse(out) as { manifest: { name: string }; plan: Record<string, unknown> };
    expect(manifest.name).toBe('demo');
    expect(plan).toMatchObject({
      d1: true,
      d1Binding: 'DB',
      d1Database: 'demo-db',
      migrationsDir: 'migrations',
      web: true,
      pages: true,
      spaShell: true,
      backupD1: true,
      locales: true,
      integration: true,
      webTests: false,
      webFilter: '@demo/web',
      pagesProject: '',
      pagesProjectDefault: 'demo-web',
      webBuildScript: '',
    });
    expect(plan['jobs']).toStrictEqual([
      'format',
      'lint',
      'typecheck',
      'test',
      'integration',
      'god-files',
      'migrations',
      'locales',
      'spa-shell',
      'doctor',
    ]);
    const named = makeRepo({
      '.rexezuge.jsonc': JSON.stringify({
        name: 'demo',
        scope: '@demo',
        features: { web: { pages: true, spaShell: false, buildScript: 'build:web', pagesProject: 'demo-spa' } },
      }),
    });
    const custom = JSON.parse((await invoke(['manifest', '--json', '--cwd', named])).out) as { plan: Record<string, unknown> };
    expect(custom.plan).toMatchObject({ webBuildScript: 'build:web', pagesProject: 'demo-spa', pagesProjectDefault: 'demo-web' });
    const human = await invoke(['manifest', '--cwd', root]);
    expect(human.out).toContain('d1: DB (demo-db)');
    expect(human.out).toContain('web: pages');
    expect(human.out).toContain('ci jobs: format, lint');
  });

  it('plans only the strict gates for a repo with no features, and a worker-served SPA without a shell', async () => {
    const bare = makeRepo({ '.rexezuge.jsonc': JSON.stringify({ name: 'demo', scope: '@demo' }), 'package.json': '{}' });
    const plan = (JSON.parse((await invoke(['manifest', '--json', '--cwd', bare])).out) as { plan: { jobs: string[]; d1Binding: string } })
      .plan;
    expect(plan.jobs).toStrictEqual(['format', 'lint', 'typecheck', 'test', 'god-files', 'doctor']);
    expect(plan.d1Binding).toBe('');
    const web = makeRepo({
      '.rexezuge.jsonc': JSON.stringify({ name: 'demo', scope: '@demo', features: { web: { pages: false, spaShell: false } } }),
      'package.json': JSON.stringify({ scripts: { 'test:web': 'x' } }),
    });
    const human = await invoke(['manifest', '--cwd', web]);
    expect(human.out).toContain('web: worker');
    expect(human.out).toContain('web-tests');
    expect(human.out).toContain('build-web');
  });

  it('fails when the manifest is missing or invalid, and takes no arguments', async () => {
    expect((await invoke(['manifest', '--cwd', makeRepo({ 'package.json': '{}' })])).err).toContain('no .rexezuge.jsonc');
    const invalid = await invoke(['manifest', '--cwd', makeRepo({ '.rexezuge.jsonc': '{"name": 1}' })]);
    expect(invalid.code).toBe(1);
    expect(invalid.err).toContain('manifest is invalid');
    expect((await invoke(['manifest', 'extra'])).err).toContain('takes no arguments');
  });
});
