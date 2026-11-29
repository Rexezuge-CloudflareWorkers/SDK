import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';

const here = (path: string): URL => new URL(`../${path}`, import.meta.url);
const json = <T>(path: string): T => parse(readFileSync(here(path), 'utf8')) as T;

interface TsConfig {
  extends?: string;
  compilerOptions: Record<string, unknown>;
}

describe('tsconfig presets', () => {
  const base = json<TsConfig>('presets/tsconfig/base.json').compilerOptions;
  const worker = json<TsConfig>('presets/tsconfig/worker.json');
  const web = json<TsConfig>('presets/tsconfig/web.json');

  it('base carries the options the family copies shared', () => {
    expect(base).toMatchObject({
      target: 'ES2022',
      module: 'ES2022',
      moduleResolution: 'Bundler',
      strict: true,
      isolatedModules: true,
      noEmit: true,
      skipLibCheck: true,
      resolveJsonModule: true,
    });
  });

  it('worker and web extend base; web adds the DOM libs and the JSX transform', () => {
    expect(worker.extends).toBe('./base.json');
    expect(web.extends).toBe('./base.json');
    expect(worker.compilerOptions['lib']).toEqual(['ES2022', 'DOM']);
    expect(web.compilerOptions).toMatchObject({ jsx: 'react-jsx', target: 'ES2022', lib: ['ES2022', 'DOM', 'DOM.Iterable'] });
    // The SPA type-checks the shared contracts package, so it may never be behind the base on target or lib.
    expect(web.compilerOptions['target']).toBe(base['target']);
    expect(web.compilerOptions['lib']).toEqual(expect.arrayContaining(base['lib'] as string[]));
    expect(worker.compilerOptions['lib']).toEqual(base['lib']);
  });
});

describe('prettier preset', () => {
  it('matches the .prettierrc the family repos carried', async () => {
    const { default: config } = (await import('../presets/prettier.mjs')) as { default: unknown };
    expect(config).toEqual({ printWidth: 140, singleQuote: true, semi: true, useTabs: false });
  });
});

describe('package exports', () => {
  const pkg = json<{ exports: Record<string, unknown>; files: string[] }>('package.json');

  it('maps every preset and the schema to a file that ships', () => {
    for (const key of ['./tsconfig/base.json', './tsconfig/worker.json', './tsconfig/web.json', './manifest.schema.json', './prettier']) {
      const target = pkg.exports[key];
      const file = typeof target === 'string' ? target : (target as { default: string }).default;
      expect(existsSync(here(file)), `${key} -> ${file}`).toBe(true);
      expect(pkg.files).toContain(file.split('/', 2)[1]);
    }
  });

  it('lists the explicit entries before the `./*` wildcard that would shadow them', () => {
    const keys = Object.keys(pkg.exports);
    expect(keys.indexOf('./tsconfig/base.json')).toBeLessThan(keys.indexOf('./*'));
    expect(keys.indexOf('./prettier')).toBeLessThan(keys.indexOf('./*'));
  });
});
