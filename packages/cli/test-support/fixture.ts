import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CLI_VERSION } from '../src/version.ts';

/**
 * A temp directory holding `files` (repo-relative path to text). Not cleaned up eagerly: the OS reaps the tmp dir,
 * and a failing test leaves its repo behind to look at.
 */
export function makeRepo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'rexezuge-cli-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  return root;
}

export function linkIn(root: string, rel: string, target: string): void {
  symlinkSync(target, path.join(root, rel));
}

/**
 * `files` minus the named paths.
 */
export function withoutFiles(files: Readonly<Record<string, string>>, remove: readonly string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([rel]) => !remove.includes(rel)));
}

const MANIFEST = JSON.stringify({
  name: 'demo',
  scope: '@demo',
  features: { d1: { binding: 'DB', database: 'demo', migrationsDir: 'migrations' } },
});

const CALLER = 'name: CI\non: push\njobs:\n  ci:\n    uses: Rexezuge-CloudflareWorkers/SDK/.github/workflows/worker-ci.yml@v1\n';

/**
 * Every file a conformant repo has, so a test can break one thing at a time.
 */
export function conformantFiles(version = CLI_VERSION): Record<string, string> {
  return {
    '.rexezuge.jsonc': MANIFEST,
    'pnpm-workspace.yaml': `packages:\n  - 'apps/*'\n\ncatalog:\n  '@rexezuge/http': ^${version}\n  '@rexezuge/tooling': ^${version}\n`,
    'package.json': JSON.stringify({
      name: 'demo',
      prettier: '@rexezuge/tooling/prettier',
      engines: { node: '>=24' },
      scripts: Object.fromEntries(
        ['checks', 'typecheck', 'lint', 'lint:check', 'format', 'format:check', 'test', 'test:coverage', 'typegen'].map((name) => [
          name,
          'true',
        ]),
      ),
      devDependencies: { '@rexezuge/tooling': 'catalog:' },
    }),
    'apps/api/package.json': JSON.stringify({ name: '@demo/api', dependencies: { '@rexezuge/http': 'catalog:' } }),
    'tsconfig.json': '{ "extends": "@rexezuge/tooling/tsconfig/base.json" }',
    'apps/api/tsconfig.json': '{ "extends": "@rexezuge/tooling/tsconfig/worker.json" }',
    'eslint.config.mjs': "import { defineRepoLintConfig } from '@rexezuge/tooling/eslint';\nexport default defineRepoLintConfig({});\n",
    'vitest.config.mts':
      "import { defineRepoVitestConfig } from '@rexezuge/tooling/vitest-repo';\nexport default defineRepoVitestConfig({ scope: '@demo' });\n",
    '.github/workflows/ci.yml': CALLER,
    '.github/workflows/backup-main.yml': CALLER.replace('worker-ci', 'backup-main'),
    '.github/workflows/backup-main.yml': CALLER.replace('worker-ci', 'backup-main'),
    LICENSE: 'MIT',
    '.editorconfig': 'root = true\n',
    'AGENTS.md': '# Agents\n',
    '.nvmrc': '24\n',
    'migrations/0001_init.sql': 'CREATE TABLE t (id TEXT);\n',
    'migrations/migrations.lock.json': '{}',
  };
}
