import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conformantFiles, makeRepo } from '../../test-support/fixture.ts';
import { runDoctor } from '../doctor/run.ts';
import { lineDelta } from './plan.ts';
import { runSync } from './run.ts';
import { CLI_VERSION } from '../version.ts';
import { WORKFLOW_REF } from '../workflow-callers.ts';

const DRIFTED: Record<string, string> = {
  ...conformantFiles(),
  'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n\noverrides:\n  '@rexezuge/http': 1.9.0\n",
  'package.json': JSON.stringify({
    name: 'demo',
    scripts: { test: 'vitest run' },
    devDependencies: { '@rexezuge/tooling': '^1.9.0' },
    pnpm: { overrides: { '@rexezuge/errors': '1.9.0', lodash: '1' } },
  }),
  'apps/api/package.json': JSON.stringify({ name: '@demo/api', dependencies: { '@rexezuge/http': '^1.9.0' } }),
  'tsconfig.json': '{ "compilerOptions": { "strict": true, "types": ["node"] } }',
  'apps/api/tsconfig.json': '{ "include": ["src"] }',
  'apps/web/tsconfig.json': '{ "include": ["src"] }',
  '.prettierrc': '{ "printWidth": 140, "singleQuote": true }',
  '.nvmrc': '20\n',
  'functions/[[path]].ts': 'export const onRequest = (c) => c.env.API_WORKER.fetch(c.request);',
  'test/mocks/cloudflare-workers.ts': 'export class DurableObject {}',
  '.github/workflows/continuous-integration.yml': 'name: CI\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
  '.github/workflows/deploy.yml': 'name: Deploy\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
  '.github/workflows/custom-thing.yml': 'name: Custom\njobs:\n  x:\n    runs-on: ubuntu-latest\n',
};

describe('sync', () => {
  it('is a dry run by default: it reports the plan and touches nothing', async () => {
    const root = makeRepo(DRIFTED);
    const before = readFileSync(path.join(root, 'package.json'), 'utf8');
    const result = await runSync(root, false);
    expect(result.after).toBeNull();
    expect(result.changes.map((change) => change.path)).toEqual(
      expect.arrayContaining([
        'pnpm-workspace.yaml',
        'package.json',
        'tsconfig.json',
        '.nvmrc',
        'CLAUDE.md',
        'functions/[[path]].ts',
        '.prettierrc',
      ]),
    );
    expect(readFileSync(path.join(root, 'package.json'), 'utf8')).toBe(before);
    expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
  });

  it('applies the repairs with --write and raises the score', async () => {
    const root = makeRepo(DRIFTED);
    const result = await runSync(root, true);
    expect(result.after?.score).toBeGreaterThan(result.before.score);
    const read = (rel: string): string => readFileSync(path.join(root, rel), 'utf8');

    const workspace = read('pnpm-workspace.yaml');
    expect(workspace).not.toContain('overrides');
    expect(workspace).toContain(`'@rexezuge/tooling': ${CLI_VERSION}\n`);
    const pkg = JSON.parse(read('package.json')) as Record<string, any>;
    expect(pkg.devDependencies['@rexezuge/tooling']).toBe('catalog:');
    expect(pkg.pnpm.overrides).toEqual({ lodash: '1' });
    expect(pkg.prettier).toBe('@rexezuge/tooling/prettier');
    expect(pkg.scripts.test).toBe('vitest run'); // existing scripts are never rewritten
    expect(Object.keys(pkg.scripts)).toEqual(
      expect.arrayContaining(['checks', 'typecheck', 'lint', 'lint:check', 'format', 'format:check', 'test:coverage', 'typegen']),
    );
    expect(JSON.parse(read('apps/api/package.json')).dependencies['@rexezuge/http']).toBe('catalog:');

    expect(read('tsconfig.json')).toContain('@rexezuge/tooling/tsconfig/base.json');
    expect(read('apps/api/tsconfig.json')).toContain('@rexezuge/tooling/tsconfig/worker.json');
    expect(read('apps/web/tsconfig.json')).toContain('@rexezuge/tooling/tsconfig/web.json');
    expect(read('tsconfig.json')).toContain('"types": ["node"]'); // keeps what the repo wrote
    expect(read('tsconfig.json')).not.toContain('"strict"'); // the preset already sets it

    expect(existsSync(path.join(root, '.prettierrc'))).toBe(false); // redundant with the preset
    expect(read('.nvmrc')).toBe('24\n');
    expect(readlinkSync(path.join(root, 'CLAUDE.md'))).toBe('AGENTS.md');
    expect(read('functions/[[path]].ts')).toBe("export { onRequest } from '@rexezuge/tooling/pages-proxy';\n");
    expect(read('test/mocks/cloudflare-workers.ts')).toBe("export * from '@rexezuge/testing/cloudflare-workers';\n");

    expect(read('.github/workflows/continuous-integration.yml')).toContain(`uses: ${WORKFLOW_REF}/worker-ci.yml@v1`);
    expect(existsSync(path.join(root, '.github/workflows/deploy.yml'))).toBe(false);
    expect(read('.github/workflows/continuous-deployment.yml')).toContain('worker-cd.yml@v1');
    expect(read('.github/workflows/custom-thing.yml')).toContain('Custom'); // no family equivalent: the repo's own
  });

  it('converges: a second run changes nothing and the fixable checks pass', async () => {
    const root = makeRepo(DRIFTED);
    await runSync(root, true);
    const again = await runSync(root, true);
    expect(again.changes).toEqual([]);
    const report = await runDoctor(root);
    const failing = report.findings.filter((finding) => finding.status === 'fail').map((finding) => finding.id);
    expect(failing).toEqual(['workflows.callers']); // custom-thing.yml is not ours to replace
  });

  it('never rewrites domain code: a Pages function that is not the proxy, an rc with custom options', async () => {
    const root = makeRepo({
      ...DRIFTED,
      'functions/[[path]].ts': 'export const onRequest = () => new Response("mine");',
      '.prettierrc': '{ "printWidth": 100 }',
      'CLAUDE.md': 'a distinct regular file',
    });
    const result = await runSync(root, true);
    expect(readFileSync(path.join(root, 'functions/[[path]].ts'), 'utf8')).toContain('mine');
    expect(existsSync(path.join(root, '.prettierrc'))).toBe(true);
    expect(lstatSync(path.join(root, 'CLAUDE.md')).isSymbolicLink()).toBe(false);
    expect(result.unfixed).toEqual(expect.arrayContaining(['vendored.pages-function', 'presets.prettier']));
  });

  it('creates the catalog and workspace file when the repo has neither', async () => {
    const files = { ...DRIFTED };
    delete (files as Record<string, string | undefined>)['pnpm-workspace.yaml'];
    const root = makeRepo(files);
    await runSync(root, true);
    expect(readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8')).toContain(`'@rexezuge/http': ${CLI_VERSION}\n`);
  });

  it('counts added and removed lines', () => {
    expect(lineDelta(null, 'a\nb')).toEqual({ added: 2, removed: 0 });
    expect(lineDelta('a\nb\nc', 'a\nx\nc\nd')).toEqual({ added: 2, removed: 1 });
  });
});
