import { CATALOG } from './versions.ts';
import type { FeatureFlags } from './render.ts';

type Json = Record<string, unknown>;

/**
 * JSON the way Prettier prints it, so a fresh repo passes `format:check`: objects stay expanded, arrays of
 * primitives sit on one line when they fit, anything else breaks per element.
 */
export function jsonText(value: unknown, indent = '', trailing = false): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every((item) => typeof item !== 'object' || item === null)) {
      const line = `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;
      if (indent.length + line.length < 120) return line;
    }
    return `[\n${value.map((item) => `${inner}${jsonText(item, inner, trailing)}`).join(',\n')}${trailing ? ',' : ''}\n${indent}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value);
    if (entries.length === 0) return '{}';
    return `{\n${entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${jsonText(item, inner, trailing)}`).join(',\n')}${trailing ? ',' : ''}\n${indent}}`;
  }
  return JSON.stringify(value);
}
type DepMap = Record<string, string>;

const catalog = (names: readonly string[]): DepMap =>
  Object.fromEntries([...names].sort((a, b) => a.localeCompare(b)).map((name) => [name, 'catalog:']));
const workspace = (names: readonly string[]): DepMap =>
  Object.fromEntries([...names].sort((a, b) => a.localeCompare(b)).map((name) => [name, 'workspace:*']));

/**
 * `.rexezuge.jsonc`: the manifest. Layers mirror the canonical tree, and the coverage floor starts where
 * the scaffold's own tests land so the first `test:coverage` passes and every later one ratchets.
 */
export function manifestText(name: string, scope: string, flags: FeatureFlags): string {
  const features: Json = {};
  if (flags.d1) features['d1'] = { binding: 'DB', database: name, migrationsDir: 'migrations' };
  if (flags.web) features['web'] = { pages: true, spaShell: false };
  if (flags.background) {
    features['background'] = true;
    features['durableObjects'] = ['CronTasks'];
  }
  if (flags.backup) features['backupD1'] = true;
  const layers: Json[] = [
    { name: 'contracts', dir: 'packages/contracts', mayImport: [] },
    { name: 'domain', dir: 'packages/domain', mayImport: ['contracts'] },
    { name: 'api', dir: 'apps/api', mayImport: ['domain', 'contracts', ...(flags.background ? ['background'] : [])], http: true },
  ];
  if (flags.background) layers.push({ name: 'background', dir: 'apps/background', mayImport: ['domain', 'contracts'] });
  if (flags.web) layers.push({ name: 'web', dir: 'apps/web', mayImport: ['contracts'], browser: true });
  const manifest: Json = {
    $schema: './node_modules/@rexezuge/tooling/schema/manifest.schema.json',
    name,
    scope,
    features,
    layers,
    quality: { coverage: { lines: 70, branches: 15, functions: 80, statements: 70 }, godFiles: { soft: 300, hard: 400 } },
  };
  return `${jsonText(manifest, '', true)}\n`;
}

const TOOLCHAIN = [
  '@types/node',
  '@vitest/coverage-v8',
  '@cloudflare/workers-types',
  'eslint',
  'eslint-config-prettier',
  'eslint-plugin-prettier',
  'eslint-plugin-regexp',
  'eslint-plugin-sonarjs',
  'eslint-plugin-unicorn',
  'globals',
  'jsonc-parser',
  'prettier',
  'typescript',
  'typescript-eslint',
  'vitest',
  'wrangler',
];

export function rootPackage(name: string, scope: string, flags: FeatureFlags): Json {
  const web = flags.web
    ? [
        '@rexezuge/web',
        '@vitejs/plugin-react',
        'eslint-plugin-react-hooks',
        'jsdom',
        'react',
        'react-dom',
        '@types/react',
        '@types/react-dom',
      ]
    : [];
  return {
    name,
    version: '0.0.0',
    private: true,
    type: 'module',
    packageManager: 'pnpm@11.2.2',
    engines: { node: '>=24' },
    scripts: {
      checks: 'pnpm run typecheck && pnpm run lint:check && pnpm run test && pnpm run format:check',
      typecheck: 'pnpm -r --if-present run typecheck && tsc --noEmit',
      lint: 'NODE_OPTIONS=--max-old-space-size=6144 eslint --fix --quiet .',
      'lint:check': 'NODE_OPTIONS=--max-old-space-size=6144 eslint --quiet .',
      format: 'prettier --write .',
      'format:check': 'prettier --check .',
      test: 'vitest run',
      'test:coverage': 'vitest run --coverage',
      typegen: 'wrangler types --config apps/api/wrangler.template.jsonc',
      doctor: 'rexezuge doctor',
      ...(flags.d1 && { 'migrations:verify': 'rexezuge migrations verify' }),
    },
    prettier: '@rexezuge/tooling/prettier',
    devDependencies: {
      ...catalog(['@rexezuge/cli', '@rexezuge/testing', '@rexezuge/tooling', ...TOOLCHAIN, ...web]),
      [`${scope}/contracts`]: 'workspace:*',
    },
  };
}

export function apiPackage(scope: string, flags: FeatureFlags): Json {
  const kit = ['@rexezuge/http', '@rexezuge/runtime', ...(flags.d1 ? ['@rexezuge/d1', '@rexezuge/errors', '@rexezuge/identity'] : [])];
  return {
    name: `${scope}/api`,
    version: '0.0.0',
    private: true,
    type: 'module',
    main: 'src/index.ts',
    scripts: { typecheck: 'tsc --noEmit' },
    dependencies: {
      ...catalog([...kit, 'chanfana', 'hono', 'zod']),
      ...workspace([`${scope}/contracts`, `${scope}/domain`, ...(flags.background ? [`${scope}/background`] : [])]),
    },
    devDependencies: catalog(['@cloudflare/workers-types', 'typescript']),
  };
}

export function backgroundPackage(scope: string): Json {
  return {
    name: `${scope}/background`,
    version: '0.0.0',
    private: true,
    type: 'module',
    main: 'src/index.ts',
    scripts: { typecheck: 'tsc --noEmit' },
    dependencies: catalog(['@rexezuge/runtime']),
    devDependencies: catalog(['@cloudflare/workers-types', 'typescript']),
  };
}

export function webPackage(scope: string): Json {
  return {
    name: `${scope}/web`,
    version: '0.0.0',
    private: true,
    type: 'module',
    scripts: { dev: 'vite', build: 'vite build', typecheck: 'tsc --noEmit' },
    dependencies: {
      ...catalog(['@rexezuge/web', 'i18next', 'lucide-react', 'react', 'react-dom', 'react-i18next', 'zod']),
      ...workspace([`${scope}/contracts`]),
    },
    devDependencies: catalog([
      '@rexezuge/tooling',
      '@tailwindcss/vite',
      '@types/react',
      '@types/react-dom',
      '@vitejs/plugin-react',
      'tailwindcss',
      'typescript',
      'vite',
    ]),
  };
}

export function libraryPackage(scope: string, dir: 'contracts' | 'domain'): Json {
  return {
    name: `${scope}/${dir}`,
    version: '0.0.0',
    private: true,
    type: 'module',
    main: 'src/index.ts',
    types: 'src/index.ts',
    scripts: { typecheck: 'tsc --noEmit' },
    dependencies: dir === 'contracts' ? { ...catalog(['@rexezuge/contracts', 'zod']) } : workspace([`${scope}/contracts`]),
    devDependencies: catalog(['typescript']),
  };
}

export function tsconfigText(preset: 'base' | 'worker' | 'web', include: readonly string[], types?: readonly string[]): string {
  const config: Json = { extends: `@rexezuge/tooling/tsconfig/${preset}.json`, include };
  if (types !== undefined) config['compilerOptions'] = { types };
  return `${jsonText(config)}\n`;
}

/**
 * `pnpm-workspace.yaml`: the packages, and a catalog of exactly the names the generated package.json files take from it.
 */
export function workspaceYaml(packages: readonly Json[]): string {
  const used = new Set<string>();
  for (const pkg of packages) {
    for (const field of ['dependencies', 'devDependencies']) {
      for (const [dep, spec] of Object.entries((pkg[field] ?? {}) as DepMap)) if (spec === 'catalog:') used.add(dep);
    }
  }
  const entries = [...used]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const version = CATALOG[name];
      if (version === undefined) throw new Error(`no catalog version for ${name}`);
      return `  ${name.startsWith('@') ? `'${name}'` : name}: ${version}`;
    });
  return `packages:\n  - 'apps/*'\n  - 'packages/*'\n\ncatalog:\n${entries.join('\n')}\n\nallowBuilds:\n  esbuild: true\n  workerd: true\n`;
}

export function wranglerTemplate(name: string, flags: FeatureFlags): string {
  const config: Json = {
    $schema: 'node_modules/wrangler/config-schema.json',
    name,
    main: 'apps/api/src/index.ts',
    compatibility_date: '2026-11-01',
    compatibility_flags: ['nodejs_compat'],
    observability: { enabled: true },
    vars: { TEAM_DOMAIN: 'https://REPLACE_ME.cloudflareaccess.com', POLICY_AUD: 'REPLACE_ME' },
  };
  if (flags.d1) {
    config['d1_databases'] = [
      { binding: 'DB', database_name: name, database_id: '00000000-0000-0000-0000-000000000000', migrations_dir: 'migrations' },
    ];
  }
  if (flags.background) {
    config['durable_objects'] = { bindings: [{ name: 'CRON_TASKS', class_name: 'CronTasks' }] };
    config['migrations'] = [{ tag: 'v1', new_sqlite_classes: ['CronTasks'] }];
    config['triggers'] = { crons: ['*/15 * * * *'] };
  }
  return `${jsonText(config, '', true)}\n`;
}
