import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { loadManifest, ManifestError, MANIFEST_FILENAME, manifestCoverageThresholds, parseManifest, validateManifest } from './manifest.ts';
import { manifestBrowserDirs, manifestHttpDirs, manifestLayerBans } from './eslint-manifest.ts';

const MINIMAL = { name: 'mail-meow', scope: '@mail-meow' };

const LAYERED = {
  ...MINIMAL,
  layers: [
    { name: 'shared', dir: 'packages/shared', mayImport: [] },
    { name: 'data', dir: 'packages/backend-data', mayImport: ['shared'] },
    { name: 'services', dir: 'packages/backend-services', mayImport: ['shared', 'data'] },
    { name: 'api', dir: 'apps/api', mayImport: ['services', 'shared'], typeOnly: ['data'], http: true, forbid: ['aws4fetch'] },
    { name: 'web', dir: 'apps/web', mayImport: [], browser: true },
  ],
};

function errorsOf(input: unknown): string[] {
  const result = validateManifest(input);
  return result.ok ? [] : result.errors;
}

describe('validateManifest', () => {
  it('validates features.workers', () => {
    const workers = (value: unknown): string[] => errorsOf({ ...MINIMAL, features: { workers: value } });
    expect(
      workers([{ template: 'apps/api/wrangler.template.jsonc' }, { template: 'apps/b/t.jsonc', config: 'apps/b/wrangler.jsonc' }]),
    ).toEqual([]);
    expect(workers([])).toEqual([expect.stringContaining('features.workers: must be a non-empty array')]);
    expect(workers([{}])).toEqual([expect.stringContaining('features.workers[0].template')]);
    expect(workers([{ template: '../x.jsonc' }])).toEqual([expect.stringContaining('repo-relative')]);
    expect(workers([{ template: 'a.jsonc', extra: 1 }])).toEqual([expect.stringContaining('unknown key')]);
    expect(workers([{ template: 'a.jsonc' }, { template: 'b.jsonc' }])).toEqual([expect.stringContaining('written by another worker')]);
  });

  it('validates features.secrets', () => {
    const secrets = (value: unknown): string[] => errorsOf({ ...MINIMAL, features: { secrets: value } });
    const tg = { source: 'external', env: 'TG_BOT_TOKEN' };
    expect(secrets({ 'telegram-bot-token': tg })).toEqual([]);
    expect(secrets({ 'telegram-bot-token': { ...tg, source: 'generated' } })).toEqual([expect.stringContaining("must be 'external'")]);
    expect(secrets({ 'telegram-bot-token': { source: 'external' } })).toEqual([expect.stringContaining('.env')]);
    expect(secrets({ 'telegram-bot-token': { ...tg, extra: 1 } })).toEqual([expect.stringContaining('unknown key')]);
    expect(secrets({ 'bad name': tg })).toEqual([expect.stringContaining('secret name')]);
    expect(secrets({ a: { ...tg, env: 'lower' } })).toEqual([expect.stringContaining('UPPER_SNAKE')]);
    for (const reserved of ['CLOUDFLARE_API_TOKEN', 'GITHUB_TOKEN', 'NODE_OPTIONS', 'PATH', 'EXTERNAL_SECRETS_JSON']) {
      expect(secrets({ a: { ...tg, env: reserved } })).toEqual([expect.stringContaining('reserved')]);
    }
    expect(secrets({ a: tg, b: tg })).toEqual([expect.stringContaining('already the source')]);
  });

  it('accepts the minimal manifest and a full one', () => {
    expect(validateManifest(MINIMAL).ok).toBe(true);
    const full = {
      $schema: './node_modules/@rexezuge/tooling/schema/manifest.schema.json',
      ...LAYERED,
      features: {
        d1: { binding: 'DB', database: 'mail-meow', migrationsDir: 'migrations' },
        web: { pages: true, spaShell: false },
        background: true,
        backupD1: true,
        durableObjects: ['MailboxDO'],
        queues: ['mail'],
        workflows: ['SyncWorkflow'],
        email: true,
        android: false,
      },
      quality: { coverage: { lines: 80, branches: 70, functions: 80, statements: 80 }, godFiles: { soft: 250, hard: 350 } },
      extensions: { 'mail-meow': { anything: [1, 2, 3] } },
    };
    expect(errorsOf(full)).toEqual([]);
  });

  it('names the field of every problem, all at once', () => {
    const errors = errorsOf({ name: '', scope: 'mail-meow', features: { d1: { binding: 'db' }, bogus: 1 }, extra: true });
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('name: must be a non-empty string'),
        expect.stringContaining('scope: "mail-meow" is invalid'),
        expect.stringContaining('features.d1.binding: "db" is invalid'),
        expect.stringContaining('features.d1.database: must be a non-empty string'),
        expect.stringContaining('features.bogus: unknown key'),
        expect.stringContaining('manifest.extra: unknown key'),
      ]),
    );
  });

  it('rejects a non-object manifest', () => {
    expect(errorsOf([])).toEqual(['manifest: must be an object']);
    expect(errorsOf(null)).toEqual(['manifest: must be an object']);
  });

  it('only lets god-file limits be lowered', () => {
    expect(errorsOf({ ...MINIMAL, quality: { godFiles: { soft: 350, hard: 400 } } })).toEqual([
      'quality.godFiles.soft: 350 is above the family limit 300: god-file limits may only be lowered',
    ]);
    expect(errorsOf({ ...MINIMAL, quality: { godFiles: { soft: 300, hard: 500 } } })[0]).toContain('may only be lowered');
    expect(errorsOf({ ...MINIMAL, quality: { godFiles: { soft: 300, hard: 400 } } })).toEqual([]);
    expect(errorsOf({ ...MINIMAL, quality: { godFiles: { soft: 200, hard: 100 } } })).toEqual([
      'quality.godFiles.soft: must not exceed quality.godFiles.hard',
    ]);
    expect(errorsOf({ ...MINIMAL, quality: { godFiles: { soft: 0.5, hard: 'x' } } })).toHaveLength(2);
  });

  it('checks coverage figures', () => {
    expect(errorsOf({ ...MINIMAL, quality: { coverage: { lines: 101, branches: 1, functions: 1, statements: 1 } } })).toEqual([
      'quality.coverage.lines: must be a number from 0 to 100',
    ]);
    expect(errorsOf({ ...MINIMAL, quality: { coverage: { lines: 1 } } })).toHaveLength(3);
  });

  it('checks layers: names, dirs, references and the type-only overlap', () => {
    const errors = errorsOf({
      ...MINIMAL,
      layers: [
        { name: 'a', dir: 'packages/a', mayImport: ['ghost'], typeOnly: ['b'] },
        { name: 'a', dir: '../b', mayImport: ['b'], typeOnly: ['b'] },
        { name: 'B', dir: 'packages/*', mayImport: 'nope' },
        'text',
      ],
    });
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('layers[0].mayImport: unknown layer "ghost"'),
        expect.stringContaining('layers[1].name: duplicate layer name "a"'),
        expect.stringContaining('layers[1].dir: "../b" must be a repo-relative directory'),
        expect.stringContaining('layers[2].dir: "packages/*" must be a repo-relative directory'),
        expect.stringContaining('layers[2].mayImport: must be an array'),
        expect.stringContaining('layers[3]: must be an object'),
      ]),
    );
    expect(errorsOf({ ...MINIMAL, layers: {} })).toEqual(['layers: must be an array of layers']);
    expect(
      errorsOf({
        ...MINIMAL,
        layers: [
          { name: 'a', dir: 'a', mayImport: [], http: 'yes' },
          { name: 'b', dir: 'a', mayImport: ['a'], typeOnly: ['a'] },
        ],
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('layers[0].http: must be a boolean'),
        expect.stringContaining('duplicate layer dir "a"'),
        expect.stringContaining('already in mayImport'),
      ]),
    );
  });

  it('keeps extensions namespaced objects', () => {
    expect(errorsOf({ ...MINIMAL, extensions: { Bad_Key: {}, ok: 3 } })).toEqual([
      'extensions.Bad_Key: namespace must be lower-case letters, digits and hyphens',
      'extensions.ok: must be an object (extensions are namespaced: one object per owner)',
    ]);
    expect(errorsOf({ ...MINIMAL, extensions: [] })).toEqual(['extensions: must be an object']);
  });

  it('validates features.kv: UPPER_SNAKE bindings, namespace names only for declared bindings', () => {
    expect(errorsOf({ ...MINIMAL, features: { kv: { bindings: ['CACHE'], namespaceNames: { CACHE: 'old-cache' } } } })).toEqual([]);
    expect(errorsOf({ ...MINIMAL, features: { kv: { bindings: [] } } })).toEqual([]);
    const errors = errorsOf({ ...MINIMAL, features: { kv: { bindings: ['cache'], namespaceNames: { OTHER: 'x', CACHE: '' }, extra: 1 } } });
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('features.kv.bindings: "cache" is invalid'),
        expect.stringContaining('features.kv.extra: unknown key'),
        expect.stringContaining('features.kv.namespaceNames.OTHER: is not listed'),
      ]),
    );
    expect(errorsOf({ ...MINIMAL, features: { kv: { bindings: 'CACHE', namespaceNames: [] } } })).toHaveLength(2);
  });

  it('accepts a legacy binding name only with a written reason, for D1 and KV', () => {
    const d1 = (extra: object, binding = 'AccessBridgeDB'): string[] =>
      errorsOf({ ...MINIMAL, features: { d1: { binding, database: 'ab', ...extra } } });
    expect(d1({ legacyName: true, reason: 'Renaming the binding is a deploy-affecting change for the live worker.' })).toEqual([]);
    // Without the exception the default rule stands.
    expect(d1({})).toEqual([expect.stringContaining('features.d1.binding: "AccessBridgeDB" is invalid')]);
    // The reason is the price: missing, blank, or without legacyName are refused.
    expect(d1({ legacyName: true })).toEqual([expect.stringContaining('features.d1.reason: must be a non-empty string')]);
    expect(d1({ legacyName: true, reason: '' })).toEqual([expect.stringContaining('features.d1.reason: must be a non-empty string')]);
    expect(d1({ reason: 'because' }, 'DB')).toEqual([expect.stringContaining('features.d1.reason: is only meaningful with legacyName')]);
    expect(d1({ legacyName: false, reason: 'x' })).toEqual(
      expect.arrayContaining([expect.stringContaining('features.d1.legacyName: must be true')]),
    );
    // An exception for a name that needs none is noise; a name that is not even an identifier is still refused.
    expect(d1({ legacyName: true, reason: 'x' }, 'DB')).toEqual([expect.stringContaining('already UPPER_SNAKE')]);
    expect(d1({ legacyName: true, reason: 'x' }, 'my-db')).toEqual([expect.stringContaining('is invalid (a binding identifier)')]);

    const kv = (kvValue: object): string[] => errorsOf({ ...MINIMAL, features: { kv: kvValue } });
    expect(kv({ bindings: ['CACHE', 'AccessBridgeKV'], legacyBindings: { AccessBridgeKV: 'predates the rule; deployed' } })).toEqual([]);
    expect(kv({ bindings: ['AccessBridgeKV'] })).toEqual([expect.stringContaining('"AccessBridgeKV" is invalid')]);
    expect(kv({ bindings: ['CACHE'], legacyBindings: { OTHER: 'x' } })).toEqual([expect.stringContaining('OTHER: is not listed')]);
    expect(kv({ bindings: ['Cache'], legacyBindings: { Cache: '' } })).toEqual([
      expect.stringContaining('features.kv.legacyBindings.Cache: must be a non-empty string'),
    ]);
    expect(kv({ bindings: ['CACHE'], legacyBindings: { CACHE: 'x' } })).toEqual([expect.stringContaining('already UPPER_SNAKE')]);
    expect(kv({ bindings: [], legacyBindings: [] })).toEqual([expect.stringContaining('legacyBindings: must be an object')]);
  });

  it('validates the SPA build script and the Pages project name', () => {
    const web = (fields: object): string[] => errorsOf({ ...MINIMAL, features: { web: { pages: true, spaShell: false, ...fields } } });
    expect(web({ buildScript: 'build:web', pagesProject: 'my-app-web' })).toEqual([]);
    expect(web({ buildScript: 'build web; rm -rf /' })).toEqual([expect.stringContaining('features.web.buildScript')]);
    expect(web({ pagesProject: 'My_App' })).toEqual([expect.stringContaining('features.web.pagesProject')]);
    expect(web({ pagesProject: '' })).toEqual([expect.stringContaining('features.web.pagesProject')]);
  });

  it('checks feature value types', () => {
    const errors = errorsOf({
      ...MINIMAL,
      features: { web: { pages: 1, spaShell: true, x: 1 }, background: 'yes', queues: [1], d1: [], durableObjects: 'X' },
    });
    expect(errors).toHaveLength(6);
  });
});

describe('parseManifest and loadManifest', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const repoWith = (text?: string): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'manifest-'));
    dirs.push(dir);
    if (text !== undefined) writeFileSync(path.join(dir, MANIFEST_FILENAME), text);
    return dir;
  };

  it('parses JSONC with comments and trailing commas', () => {
    const manifest = parseManifest('{\n // the repo\n "name": "x", "scope": "@x",\n}');
    expect(manifest.scope).toBe('@x');
  });

  it('reports syntax errors and validation errors as ManifestError', () => {
    expect(() => parseManifest('{ "name": ', 'm.jsonc')).toThrow(/m\.jsonc is not a valid family manifest[\s\S]*syntax error/);
    const failure = (() => {
      try {
        parseManifest('{"name":"x"}');
      } catch (error) {
        return error as ManifestError;
      }
      return null;
    })();
    expect(failure).toBeInstanceOf(ManifestError);
    expect(failure?.errors).toEqual(['scope: must be a non-empty string']);
  });

  it('loads null when absent, the manifest when present, and throws when invalid', () => {
    expect(loadManifest(repoWith())).toBeNull();
    expect(loadManifest(repoWith('{"name":"x","scope":"@x"}'))?.name).toBe('x');
    expect(() => loadManifest(repoWith('{"name":"x"}'))).toThrow(ManifestError);
  });

  it('resolves coverage thresholds from a path or a file URL root', () => {
    const dir = repoWith('{"name":"x","scope":"@x","quality":{"coverage":{"lines":1,"branches":2,"functions":3,"statements":4}}}');
    const expected = { lines: 1, branches: 2, functions: 3, statements: 4 };
    expect(manifestCoverageThresholds(dir)).toEqual(expected);
    expect(manifestCoverageThresholds(pathToFileURL(`${dir}/`).href)).toEqual(expected);
    expect(manifestCoverageThresholds(repoWith('{"name":"x","scope":"@x"}'))).toBeUndefined();
  });
});

describe('the shipped JSON Schema', () => {
  const schema = JSON.parse(readFileSync(new URL('../schema/manifest.schema.json', import.meta.url), 'utf8')) as {
    properties: Record<string, { properties?: Record<string, unknown>; items?: { properties: Record<string, unknown> } }>;
  };

  it('names exactly the keys the validator accepts', () => {
    const validator = (input: unknown): string[] => errorsOf(input).filter((line) => line.includes('unknown key'));
    for (const key of Object.keys(schema.properties)) expect(validator({ ...MINIMAL, [key]: undefined })).toEqual([]);
    expect(validator({ ...MINIMAL, nope: 1 })).toHaveLength(1);
    const unknownIn = (section: string, keys: string[]): string[] =>
      validator({ ...MINIMAL, [section]: Object.fromEntries(keys.map((key) => [key, undefined])) });
    expect(unknownIn('features', Object.keys(schema.properties['features']?.properties ?? {}))).toEqual([]);
    expect(unknownIn('quality', Object.keys(schema.properties['quality']?.properties ?? {}))).toEqual([]);
    const layerKeys = Object.keys(schema.properties['layers']?.items?.properties ?? {});
    expect(validator({ ...MINIMAL, layers: [Object.fromEntries(layerKeys.map((key) => [key, undefined]))] })).toEqual([]);
  });
});

describe('manifest layers as lint boundaries', () => {
  it('derives bans from what each layer may not import', () => {
    const bans = manifestLayerBans(LAYERED as never);
    const of = (dir: string) => bans.filter((ban) => ban.dir === dir);
    expect(of('packages/shared')[0]?.ban).toEqual(['@mail-meow/*']);
    expect(of('packages/backend-data')[0]?.ban).toEqual(['@mail-meow/backend-services', '@mail-meow/api', '@mail-meow/web']);
    const api = of('apps/api');
    expect(api[0]?.ban).toEqual(['@mail-meow/web']);
    expect(api.find((ban) => ban.allowTypeImports === true)?.ban).toEqual(['@mail-meow/backend-data']);
    expect(api.find((ban) => ban.ban.includes('aws4fetch'))?.message).toBe('api may not import this package');
    expect(of('apps/web')[0]?.ban).toEqual(['@mail-meow/*']);
  });

  it('lists http and browser dirs', () => {
    expect(manifestHttpDirs(LAYERED as never)).toEqual(['apps/api']);
    expect(manifestHttpDirs(null)).toEqual([]);
    expect(manifestBrowserDirs(null)).toEqual(['apps/web']);
    expect(manifestBrowserDirs(LAYERED as never)).toEqual(['apps/web']);
    expect(manifestBrowserDirs(MINIMAL as never)).toEqual([]);
    expect(manifestBrowserDirs({ ...MINIMAL, features: { web: { pages: true, spaShell: true } } })).toEqual(['apps/web']);
  });
});
