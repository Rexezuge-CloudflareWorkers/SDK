import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CLI_VERSION, runDoctor } from '@rexezuge/cli';
import { parseManifest } from '@rexezuge/tooling/manifest';
import { describe, expect, it } from 'vitest';
import { run } from './cli.ts';
import { jsonText } from './configs.ts';
import { KNOWN_FEATURES, parseFeatures } from './features.ts';
import { render } from './render.ts';
import { scaffold } from './scaffold.ts';

const tmp = (): string => mkdtempSync(path.join(tmpdir(), 'create-worker-'));
const ALL = 'd1,web,background,backup-d1';

function scaffoldInto(name: string, features: string): string {
  const dir = path.join(tmp(), name);
  scaffold({ dir, name, features: parseFeatures(features), year: '2026' });
  return dir;
}

describe('scaffold', () => {
  it('writes the canonical repo for every feature and passes doctor at 100%', async () => {
    const dir = scaffoldInto('acme-app', ALL);
    const report = await runDoctor(dir);
    expect(report.findings.filter((finding) => finding.status === 'fail')).toEqual([]);
    expect(report.score).toBe(100);

    for (const file of [
      '.rexezuge.jsonc',
      '.editorconfig',
      '.nvmrc',
      '.prettierignore',
      'LICENSE',
      'AGENTS.md',
      'eslint.config.mjs',
      'vitest.config.mts',
      'tsconfig.json',
      'pnpm-workspace.yaml',
      'apps/api/src/index.ts',
      'apps/api/src/app.ts',
      'apps/api/wrangler.template.jsonc',
      'apps/background/src/index.ts',
      'apps/web/src/App.tsx',
      'apps/web/src/i18n.ts',
      'apps/web/src/api.ts',
      'apps/web/vite.config.ts',
      'functions/[[path]].ts',
      'packages/contracts/src/index.ts',
      'packages/domain/src/index.ts',
      'migrations/0001_user_identity.sql',
      'migrations/migrations.lock.json',
      'test/unit/user-me.test.ts',
      'test/web/spa.test.ts',
      '.github/workflows/continuous-integration.yml',
      '.github/workflows/continuous-deployment.yml',
      '.github/workflows/scheduled-version-update.yml',
      '.github/workflows/backup-main.yml',
      '.github/workflows/backup-d1.yml',
    ]) {
      expect(existsSync(path.join(dir, file)), file).toBe(true);
    }
    expect(lstatSync(path.join(dir, 'CLAUDE.md')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(path.join(dir, 'CLAUDE.md'))).toBe('AGENTS.md');
  });

  it('uses the catalog, presets, the manifest and the kit building blocks', () => {
    const dir = scaffoldInto('acme-app', ALL);
    const read = (rel: string): string => readFileSync(path.join(dir, rel), 'utf8');
    const manifest = parseManifest(read('.rexezuge.jsonc'));
    expect(manifest).toMatchObject({ name: 'acme-app', scope: '@acme-app' });
    expect(manifest.features).toMatchObject({ d1: { binding: 'DB' }, web: { pages: true }, background: true, backupD1: true });

    for (const rel of ['package.json', 'apps/api/package.json', 'apps/web/package.json', 'packages/contracts/package.json']) {
      const pkg = JSON.parse(read(rel)) as Record<string, Record<string, string>>;
      const kit = Object.entries({ ...pkg['dependencies'], ...pkg['devDependencies'] }).filter(([name]) => name.startsWith('@rexezuge/'));
      expect(kit.length).toBeGreaterThan(0);
      for (const [name, spec] of kit) expect(spec, `${rel} ${name}`).toBe('catalog:');
    }
    expect(read('pnpm-workspace.yaml')).not.toContain('overrides');
    expect(read('pnpm-workspace.yaml')).toContain("'@rexezuge/tooling': " + CLI_VERSION);
    expect(JSON.parse(read('package.json'))).toMatchObject({ prettier: '@rexezuge/tooling/prettier', engines: { node: '>=24' } });

    expect(read('eslint.config.mjs')).toContain("defineRepoLintConfig({ scope: '@acme-app' })");
    expect(read('vitest.config.mts')).toContain('defineRepoVitestConfig');
    expect(read('tsconfig.json')).toContain('@rexezuge/tooling/tsconfig/base.json');
    expect(read('apps/web/tsconfig.json')).toContain('@rexezuge/tooling/tsconfig/web.json');
    expect(read('apps/api/src/app.ts')).toContain('createApiApp');
    expect(read('apps/api/src/app.ts')).toContain('registerContract');
    expect(read('packages/contracts/src/index.ts')).toContain("path: '/user/me'");
    expect(read('apps/background/src/index.ts')).toContain('extends CronTasksDurableObject');
    expect(read('apps/web/src/i18n.ts')).toContain('createSpaI18n');
    expect(read('apps/web/src/api.ts')).toContain('createContractClient');
    expect(read('apps/web/src/App.tsx')).toContain('useCurrentUser');
    expect(read('test/unit/user-me.test.ts')).toContain('@rexezuge/testing');
    expect(read('functions/[[path]].ts')).toBe("export { onRequest } from '@rexezuge/tooling/pages-proxy';\n");
    expect(read('AGENTS.md')).toContain('docs/conventions.md');
    expect(read('.github/workflows/continuous-integration.yml')).toContain(
      'uses: Rexezuge-CloudflareWorkers/SDK/.github/workflows/worker-ci.yml@v1',
    );
    expect(read('LICENSE')).toContain('Copyright (c) 2026 The Acme App Authors');
    expect(read('migrations/0001_user_identity.sql')).toContain('user_emails');
    // The SPA's i18next placeholder survives templating; no template tag does.
    expect(read('apps/web/src/locales/en/translation.json')).toContain('{{email}}');
    for (const file of ['apps/api/src/app.ts', 'apps/api/src/index.ts', 'AGENTS.md', 'vitest.config.mts', '.gitignore']) {
      expect(read(file)).not.toMatch(/\{\{[#^/]/);
    }
  });

  it.each(['', 'd1', 'web', 'background', 'd1,backup-d1', 'd1,web', 'web,background'])(
    'passes doctor at 100%% with features "%s"',
    async (features) => {
      const dir = scaffoldInto('lean', features);
      const report = await runDoctor(dir);
      expect(report.findings.filter((finding) => finding.status === 'fail')).toEqual([]);
      expect(report.score).toBe(100);
      const has = (rel: string): boolean => existsSync(path.join(dir, rel));
      const on = new Set(features.split(',').filter(Boolean));
      expect(has('migrations')).toBe(on.has('d1'));
      expect(has('apps/web')).toBe(on.has('web'));
      expect(has('functions/[[path]].ts')).toBe(on.has('web'));
      expect(has('apps/background')).toBe(on.has('background'));
      expect(has('.github/workflows/backup-d1.yml')).toBe(on.has('backup-d1'));
      expect(readFileSync(path.join(dir, 'apps/api/src/index.ts'), 'utf8').includes('UserIdentityService')).toBe(on.has('d1'));
    },
  );

  it('refuses a bad name, a bad scope and a non-empty directory', () => {
    const features = parseFeatures('');
    expect(() => scaffold({ dir: path.join(tmp(), 'x'), name: 'Bad Name', features })).toThrow('invalid name');
    expect(() => scaffold({ dir: path.join(tmp(), 'x'), name: 'ok', scope: 'nope', features })).toThrow('invalid scope');
    const occupied = tmp();
    writeFileSync(path.join(occupied, 'file'), '');
    expect(() => scaffold({ dir: occupied, name: 'ok', features })).toThrow('is not empty');
    const empty = path.join(tmp(), 'empty');
    mkdirSync(empty);
    expect(scaffold({ dir: empty, name: 'ok', features, scope: '@custom', author: 'Me' }).files).toContain('AGENTS.md');
    expect(readFileSync(path.join(empty, 'LICENSE'), 'utf8')).toContain('Copyright (c)');
    expect(readFileSync(path.join(empty, 'eslint.config.mjs'), 'utf8')).toContain("'@custom'");
  });
});

describe('features', () => {
  it('parses the list, rejects typos and a backup without D1', () => {
    expect(parseFeatures(ALL)).toEqual({ d1: true, web: true, background: true, backup: true });
    expect(parseFeatures(undefined)).toEqual({ d1: false, web: false, background: false, backup: false });
    expect(parseFeatures(' web , ,d1')).toMatchObject({ web: true, d1: true });
    expect(() => parseFeatures('d1,wbe')).toThrow('unknown feature(s): wbe');
    expect(() => parseFeatures('backup-d1')).toThrow('needs d1');
    expect(KNOWN_FEATURES).toContain('backup-d1');
  });
});

describe('render', () => {
  const vars = { name: 'n', scope: '@n', Title: 'N', year: '2026', author: 'a' };
  const flags = { d1: true, web: false, background: false, backup: false };

  it('keeps or drops feature blocks, line and inline, nested, and leaves unknown tokens alone', () => {
    expect(render('a\n{{#d1}}\nyes\n{{/d1}}\nb\n', vars, flags)).toBe('a\nyes\nb\n');
    expect(render('a\n{{#web}}\nno\n{{/web}}\nb\n', vars, flags)).toBe('a\nb\n');
    expect(render('a\n{{^web}}\nnot-web\n{{/web}}\n', vars, flags)).toBe('a\nnot-web\n');
    expect(render('[{{#d1}}x{{/d1}}{{#web}}y{{/web}}]', vars, flags)).toBe('[x]');
    expect(render('{{#d1}}\n{{#web}}\nboth\n{{/web}}\nd1\n{{/d1}}\n', vars, flags)).toBe('d1\n');
    expect(render('{{name}} {{scope}} {{Title}} {{year}} {{author}} {{email}}', vars, flags)).toBe('n @n N 2026 a {{email}}');
  });
});

describe('jsonText', () => {
  it('prints what Prettier prints: expanded objects, short primitive arrays inline, optional trailing commas', () => {
    expect(jsonText({ a: [], b: {}, c: ['x', 1], d: [{ e: 1 }], f: null })).toBe(
      '{\n  "a": [],\n  "b": {},\n  "c": ["x", 1],\n  "d": [\n    {\n      "e": 1\n    }\n  ],\n  "f": null\n}',
    );
    expect(jsonText({ a: { b: 1 }, c: [{ d: 1 }] }, '', true)).toContain('"b": 1,\n  },');
    expect(jsonText(['x'.repeat(130)])).toContain('\n');
  });
});

describe('create-worker command', () => {
  function io(): { out: string[]; err: string[]; io: { out(line: string): void; err(line: string): void } } {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, io: { out: (line) => void out.push(line), err: (line) => void err.push(line) } };
  }

  it('scaffolds, runs doctor and exits 0', async () => {
    const sink = io();
    const dir = path.join(tmp(), 'cli-app');
    expect(await run([dir, '--features', 'd1,web', '--author', 'Acme'], sink.io)).toBe(0);
    expect(sink.out.join('\n')).toContain('rexezuge doctor: 100/100');
    expect(readFileSync(path.join(dir, 'LICENSE'), 'utf8')).toContain('Acme');
    expect(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))).toMatchObject({ name: 'cli-app' });
  });

  it('honours --name, --scope and --no-doctor', async () => {
    const sink = io();
    const dir = path.join(tmp(), 'dir');
    expect(await run([dir, '--name', 'other', '--scope', '@other', '--no-doctor'], sink.io)).toBe(0);
    expect(sink.out.join('\n')).not.toContain('doctor');
    expect(readFileSync(path.join(dir, '.rexezuge.jsonc'), 'utf8')).toContain('"scope": "@other"');
  });

  it('prints help, and fails with a message on missing directory, bad feature, unknown flag or occupied directory', async () => {
    const help = io();
    expect(await run(['--help'], help.io)).toBe(0);
    expect(help.out.join('\n')).toContain('--features');
    const missing = io();
    expect(await run([], missing.io)).toBe(1);
    expect(missing.err.join('\n')).toContain('Usage');
    expect(await run(['a', 'b'], io().io)).toBe(1);
    const bad = io();
    expect(await run([path.join(tmp(), 'z'), '--features', 'nope'], bad.io)).toBe(1);
    expect(bad.err.join('\n')).toContain('unknown feature');
    const flag = io();
    expect(await run(['--wat'], flag.io)).toBe(1);
    const occupied = tmp();
    writeFileSync(path.join(occupied, 'f'), '');
    const taken = io();
    expect(await run([occupied, '--name', 'ok'], taken.io)).toBe(1);
    expect(taken.err.join('\n')).toContain('is not empty');
  });
});
