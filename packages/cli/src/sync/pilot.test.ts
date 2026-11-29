import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conformantFiles, linkIn, makeRepo as rawRepo } from '../../test-support/fixture.ts';
import { runDoctor } from '../doctor/run.ts';
import { CLI_VERSION } from '../version.ts';
import { applyPreset } from './tsconfig.ts';
import { runSync } from './run.ts';

function makeRepo(files: Record<string, string>): string {
  const root = rawRepo(files);
  linkIn(root, 'CLAUDE.md', 'AGENTS.md');
  return root;
}

const read = (root: string, rel: string): string => readFileSync(path.join(root, rel), 'utf8');
const idsFailing = async (root: string): Promise<string[]> =>
  (await runDoctor(root)).findings.filter((finding) => finding.status === 'fail').map((finding) => finding.id);

describe('temporary local links', () => {
  const linked = (extra: Record<string, string> = {}): Record<string, string> => ({
    ...conformantFiles(),
    'package.json': JSON.stringify({
      name: 'demo',
      prettier: '@rexezuge/tooling/prettier',
      engines: { node: '>=24' },
      scripts: Object.fromEntries(
        ['checks', 'typecheck', 'lint', 'lint:check', 'format', 'format:check', 'test', 'test:coverage', 'typegen'].map((n) => [n, 'true']),
      ),
      devDependencies: { '@rexezuge/tooling': 'link:../SDK/packages/tooling', '@rexezuge/cli': 'link:../SDK/packages/cli' },
    }),
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n\ncatalog:\n  '@rexezuge/http': 1.13.0\n",
    ...extra,
  });

  it('warns on a root link: and does not fail the catalog checks', async () => {
    const root = makeRepo(linked());
    const report = await runDoctor(root);
    const finding = (id: string) => report.findings.find((entry) => entry.id === id);
    expect(finding('catalog.temp-link')?.status).toBe('fail');
    expect(finding('catalog.temp-link')?.severity).toBe('warn');
    expect(finding('catalog.temp-link')?.details).toHaveLength(2);
    expect(finding('catalog.present')?.status).toBe('pass');
    expect(finding('catalog.protocol')?.status).toBe('pass');
    expect(report.errors).toBe(0);
  });

  it('keeps links in a non-root package, and links to non-@rexezuge packages, as errors', async () => {
    const inApp = makeRepo(
      linked({
        'apps/api/package.json': JSON.stringify({
          name: '@demo/api',
          dependencies: { '@rexezuge/http': 'link:../../../SDK/packages/http' },
        }),
      }),
    );
    expect(await idsFailing(inApp)).toContain('catalog.protocol');
    const foreign = makeRepo(
      linked({ 'apps/api/package.json': JSON.stringify({ name: '@demo/api', dependencies: { '@rexezuge/http': 'file:../x' } }) }),
    );
    expect(await idsFailing(foreign)).toContain('catalog.protocol');
  });

  it('sync --write never rewrites a link:, and writes exact versions for the rest', async () => {
    const root = makeRepo(
      linked({
        'apps/api/package.json': JSON.stringify({
          name: '@demo/api',
          dependencies: { '@rexezuge/http': '^1.9.0', '@rexezuge/errors': '^1.9.0', '@rexezuge/nope': '^1.0.0' },
        }),
      }),
    );
    const result = await runSync(root, true);
    const pkg = JSON.parse(read(root, 'package.json')) as { devDependencies: Record<string, string> };
    expect(pkg.devDependencies['@rexezuge/tooling']).toBe('link:../SDK/packages/tooling');
    expect(pkg.devDependencies['@rexezuge/cli']).toBe('link:../SDK/packages/cli');
    const workspace = read(root, 'pnpm-workspace.yaml');
    expect(workspace).toContain(`'@rexezuge/errors': ${CLI_VERSION}\n`);
    expect(workspace).not.toContain('^');
    expect(workspace).not.toContain('@rexezuge/tooling');
    expect(workspace).not.toContain('@rexezuge/nope');
    expect(result.notes.join('\n')).toContain('@rexezuge/nope');
    const api = JSON.parse(read(root, 'apps/api/package.json')) as { dependencies: Record<string, string> };
    expect(api.dependencies['@rexezuge/errors']).toBe('catalog:');
  });
});

describe('tsconfig sync', () => {
  it('puts extends first, keeps the repo formatting and drops only entries equal to the preset', () => {
    const text =
      '{\n    // keep me\n    "compilerOptions": { "strict": true, "types": ["node"], "target": "ES2020", "lib": ["ES2022", "DOM"] },\n    "include": ["src"]\n}\n';
    const next = applyPreset(text, 'worker');
    expect(next.indexOf('"extends"')).toBeLessThan(next.indexOf('"compilerOptions"'));
    expect(next).toContain('// keep me');
    expect(next).toContain('"include": ["src"]');
    expect(next).toContain('"types": ["node"]');
    expect(next).toContain('"target": "ES2020"'); // differs from the preset: never removed
    expect(next).not.toContain('"strict"');
    expect(next).not.toContain('"lib"');
  });

  it('removes compilerOptions when every entry was redundant, and handles an empty file', () => {
    expect(applyPreset('{ "compilerOptions": { "strict": true } }', 'base')).not.toContain('compilerOptions');
    expect(JSON.parse(applyPreset('{}', 'web')) as object).toEqual({ extends: '@rexezuge/tooling/tsconfig/web.json' });
    expect(applyPreset('{ "include": ["a"], "compilerOptions": 3 }', 'base')).toContain('"compilerOptions": 3');
  });

  it('does not treat a differing array as equal', () => {
    expect(applyPreset('{ "compilerOptions": { "lib": ["ES2021", "DOM"] } }', 'worker')).toContain('ES2021');
  });
});

describe('written files', () => {
  it('end with exactly one newline', async () => {
    const files: Record<string, string> = { ...conformantFiles(), '.nvmrc': '20\n\n', 'tsconfig.json': '{}' };
    files['package.json'] = (files['package.json'] ?? '').replace('"engines":{"node":">=24"},', '');
    const root = makeRepo(files);
    await runSync(root, true);
    expect(read(root, '.nvmrc')).toBe('24\n');
    expect(read(root, 'tsconfig.json').endsWith('}\n')).toBe(true);
    expect(read(root, 'tsconfig.json').endsWith('\n\n')).toBe(false);
  });
});

describe('stale family actions', () => {
  const action = (name: string, body = 'runs:\n  using: composite\n'): Record<string, string> => ({
    [`.github/actions/${name}/action.yml`]: body,
  });
  const caller = 'name: CI\njobs:\n  ci:\n    uses: Rexezuge-CloudflareWorkers/SDK/.github/workflows/worker-ci.yml@v1\n';

  it('removes setup-env and retry-step when no workflow uses them, and nothing else', async () => {
    const root = makeRepo({
      ...conformantFiles(),
      '.github/workflows/continuous-integration.yml': caller,
      ...action('setup-env', 'uses: ./.github/actions/retry-step'),
      ...action('retry-step'),
      ...action('my-own'),
    });
    expect(await idsFailing(root)).toEqual(['workflows.stale-actions']);
    const result = await runSync(root, true);
    expect(result.changes.map((change) => change.path).sort()).toEqual([
      '.github/actions/retry-step/action.yml',
      '.github/actions/setup-env/action.yml',
    ]);
    expect(existsSync(path.join(root, '.github/actions/setup-env'))).toBe(false);
    expect(existsSync(path.join(root, '.github/actions/my-own/action.yml'))).toBe(true);
  });

  it('keeps an action a remaining workflow references, even through another action', async () => {
    const root = makeRepo({
      ...conformantFiles(),
      '.github/workflows/continuous-integration.yml': caller,
      '.github/workflows/custom-thing.yml': 'jobs:\n  x:\n    steps:\n      - uses: ./.github/actions/setup-env\n',
      ...action('setup-env', 'uses: ./.github/actions/retry-step'),
      ...action('retry-step'),
    });
    expect((await runSync(root, true)).changes).toEqual([]);
    expect(existsSync(path.join(root, '.github/actions/retry-step/action.yml'))).toBe(true);
  });

  it('ignores references from a workflow that sync is about to replace with a caller', async () => {
    const root = makeRepo({
      ...conformantFiles(),
      '.github/workflows/continuous-integration.yml': 'name: CI\njobs:\n  b:\n    steps:\n      - uses: ./.github/actions/setup-env\n',
      ...action('setup-env'),
    });
    await runSync(root, true);
    expect(existsSync(path.join(root, '.github/actions/setup-env'))).toBe(false);
  });
});
