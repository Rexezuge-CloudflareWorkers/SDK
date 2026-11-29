import type { FamilyManifest, ManifestValidation } from './manifest.ts';

/**
Family default god-file limits: a manifest may only lower them.
*/
export const FAMILY_GOD_FILE_LIMITS = { soft: 300, hard: 400 } as const;

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const SCOPE_RE = /^@[a-z0-9][a-z0-9-]*$/;
const NAME_RE = /^[a-z][a-z0-9-]*$/;
const COVERAGE_KEYS = ['lines', 'branches', 'functions', 'statements'] as const;

/**
Collects errors under a dotted path so every message names its field.
*/
class Check {
  readonly errors: string[] = [];
  fail(at: string, message: string): void {
    this.errors.push(`${at}: ${message}`);
  }
  /**
  Refuse unknown keys: the closed side.
  */
  keys(at: string, value: Obj, allowed: readonly string[]): void {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.fail(`${at}.${key}`, `unknown key (allowed: ${allowed.join(', ')})`);
    }
  }
  obj(at: string, value: unknown): Obj | null {
    if (isObj(value)) return value;
    this.fail(at, 'must be an object');
    return null;
  }
  str(at: string, value: unknown, pattern?: RegExp, hint?: string): value is string {
    if (typeof value !== 'string' || value === '') {
      this.fail(at, 'must be a non-empty string');
      return false;
    }
    if (pattern && !pattern.test(value)) {
      this.fail(at, `${JSON.stringify(value)} is invalid${hint ? ` (${hint})` : ''}`);
      return false;
    }
    return true;
  }
  bool(at: string, value: unknown): void {
    if (typeof value !== 'boolean') this.fail(at, 'must be a boolean');
  }
  strings(at: string, value: unknown): value is string[] {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item === '')) {
      this.fail(at, 'must be an array of non-empty strings');
      return false;
    }
    return true;
  }
}

const BINDING_RE = /^[A-Z][A-Z0-9_]*$/;

function checkKv(c: Check, value: unknown): void {
  const kv = c.obj('features.kv', value);
  if (!kv) return;
  c.keys('features.kv', kv, ['bindings', 'namespaceNames']);
  const bindings = c.strings('features.kv.bindings', kv.bindings) ? kv.bindings : [];
  for (const binding of bindings) c.str('features.kv.bindings', binding, BINDING_RE, 'an UPPER_SNAKE binding name');
  if (kv.namespaceNames === undefined) return;
  const names = c.obj('features.kv.namespaceNames', kv.namespaceNames);
  if (!names) return;
  for (const [binding, name] of Object.entries(names)) {
    const at = `features.kv.namespaceNames.${binding}`;
    if (!bindings.includes(binding)) c.fail(at, 'is not listed in features.kv.bindings');
    c.str(at, name);
  }
}

function checkRepoPath(c: Check, at: string, value: unknown): value is string {
  if (!c.str(at, value)) return false;
  if (/[*?{}]/.test(value) || value.startsWith('/') || value.split('/').includes('..')) {
    c.fail(at, `${JSON.stringify(value)} must be a repo-relative file path without globs or '..'`);
    return false;
  }
  return true;
}

function checkWorkers(c: Check, value: unknown): void {
  if (!Array.isArray(value) || value.length === 0) {
    c.fail('features.workers', 'must be a non-empty array');
    return;
  }
  const configs = new Set<string>();
  value.forEach((entry: unknown, index) => {
    const at = `features.workers[${index}]`;
    const worker = c.obj(at, entry);
    if (!worker) return;
    c.keys(at, worker, ['template', 'config']);
    checkRepoPath(c, `${at}.template`, worker.template);
    const config = worker.config === undefined ? 'wrangler.jsonc' : worker.config;
    if (worker.config !== undefined && !checkRepoPath(c, `${at}.config`, worker.config)) return;
    if (configs.has(config as string)) c.fail(`${at}.config`, `${JSON.stringify(config)} is written by another worker`);
    configs.add(config as string);
  });
}

function checkFeatures(c: Check, value: unknown): void {
  const features = c.obj('features', value);
  if (!features) return;
  c.keys('features', features, [
    'd1',
    'kv',
    'workers',
    'web',
    'background',
    'backupD1',
    'durableObjects',
    'queues',
    'workflows',
    'email',
    'android',
  ]);
  if (features.d1 !== undefined) {
    const d1 = c.obj('features.d1', features.d1);
    if (d1) {
      c.keys('features.d1', d1, ['binding', 'database', 'migrationsDir']);
      c.str('features.d1.binding', d1.binding, /^[A-Z][A-Z0-9_]*$/, 'an UPPER_SNAKE binding name');
      c.str('features.d1.database', d1.database);
      if (d1.migrationsDir !== undefined) c.str('features.d1.migrationsDir', d1.migrationsDir);
    }
  }
  if (features.kv !== undefined) checkKv(c, features.kv);
  if (features.workers !== undefined) checkWorkers(c, features.workers);
  if (features.web !== undefined) {
    const web = c.obj('features.web', features.web);
    if (web) {
      c.keys('features.web', web, ['pages', 'spaShell', 'buildScript', 'pagesProject']);
      c.bool('features.web.pages', web.pages);
      c.bool('features.web.spaShell', web.spaShell);
      if (web.buildScript !== undefined)
        c.str('features.web.buildScript', web.buildScript, /^[\w:.-]+$/, 'a root package.json script name');
      if (web.pagesProject !== undefined) {
        c.str(
          'features.web.pagesProject',
          web.pagesProject,
          /^[a-z0-9][a-z0-9-]{0,57}$/,
          'lower-case letters, digits and hyphens, at most 58',
        );
      }
    }
  }
  for (const flag of ['background', 'backupD1', 'email', 'android'] as const) {
    if (features[flag] !== undefined) c.bool(`features.${flag}`, features[flag]);
  }
  for (const list of ['durableObjects', 'queues', 'workflows'] as const) {
    if (features[list] !== undefined) c.strings(`features.${list}`, features[list]);
  }
}

function checkLayer(c: Check, at: string, layer: Obj): void {
  c.keys(at, layer, ['name', 'dir', 'package', 'mayImport', 'typeOnly', 'forbid', 'forbidMessage', 'http', 'browser']);
  c.str(`${at}.name`, layer.name, NAME_RE, 'lower-case letters, digits and hyphens');
  if (c.str(`${at}.dir`, layer.dir) && (/[*?{}]/.test(layer.dir) || layer.dir.startsWith('/') || layer.dir.split('/').includes('..'))) {
    c.fail(`${at}.dir`, `${JSON.stringify(layer.dir)} must be a repo-relative directory without globs`);
  }
  if (layer.package !== undefined) c.str(`${at}.package`, layer.package);
  if (layer.forbidMessage !== undefined) c.str(`${at}.forbidMessage`, layer.forbidMessage);
  for (const list of ['mayImport', 'typeOnly', 'forbid'] as const) {
    if (layer[list] !== undefined || list === 'mayImport') c.strings(`${at}.${list}`, layer[list]);
  }
  for (const flag of ['http', 'browser'] as const) if (layer[flag] !== undefined) c.bool(`${at}.${flag}`, layer[flag]);
}

function checkLayers(c: Check, value: unknown): void {
  if (!Array.isArray(value)) {
    c.fail('layers', 'must be an array of layers');
    return;
  }
  const names = new Set<string>();
  const dirs = new Set<string>();
  value.forEach((entry: unknown, index) => {
    const at = `layers[${index}]`;
    const layer = c.obj(at, entry);
    if (!layer) return;
    checkLayer(c, at, layer);
    if (typeof layer.name === 'string') {
      if (names.has(layer.name)) c.fail(`${at}.name`, `duplicate layer name ${JSON.stringify(layer.name)}`);
      names.add(layer.name);
    }
    if (typeof layer.dir !== 'string') {
      return;
    }

    if (dirs.has(layer.dir)) c.fail(`${at}.dir`, `duplicate layer dir ${JSON.stringify(layer.dir)}`);
    dirs.add(layer.dir);
  });
  value.forEach((entry: unknown, index) => {
    if (!isObj(entry)) return;
    for (const list of ['mayImport', 'typeOnly'] as const) {
      const refs = entry[list];
      if (!Array.isArray(refs)) continue;
      for (const ref of refs) {
        if (typeof ref === 'string' && !names.has(ref)) c.fail(`layers[${index}].${list}`, `unknown layer ${JSON.stringify(ref)}`);
        if (list === 'typeOnly' && Array.isArray(entry.mayImport) && entry.mayImport.includes(ref)) {
          c.fail(`layers[${index}].typeOnly`, `${JSON.stringify(ref)} is already in mayImport`);
        }
      }
    }
  });
}

function checkQuality(c: Check, value: unknown): void {
  const quality = c.obj('quality', value);
  if (!quality) return;
  c.keys('quality', quality, ['coverage', 'godFiles']);
  if (quality.coverage !== undefined) checkCoverage(c, quality.coverage);
  if (quality.godFiles !== undefined) checkGodFiles(c, quality.godFiles);
}

function checkGodFiles(c: Check, value: unknown): void {
  const god = c.obj('quality.godFiles', value);
  if (!god) return;
  c.keys('quality.godFiles', god, ['soft', 'hard']);
  for (const key of ['soft', 'hard'] as const) {
    const limit = god[key];
    const ceiling = FAMILY_GOD_FILE_LIMITS[key];
    if (!Number.isInteger(limit) || (limit as number) < 1) c.fail(`quality.godFiles.${key}`, 'must be a positive integer');
    else if ((limit as number) > ceiling) {
      c.fail(`quality.godFiles.${key}`, `${String(limit)} is above the family limit ${ceiling}: god-file limits may only be lowered`);
    }
  }
  if (typeof god.soft === 'number' && typeof god.hard === 'number' && god.soft > god.hard) {
    c.fail('quality.godFiles.soft', 'must not exceed quality.godFiles.hard');
  }
}

function checkCoverage(c: Check, value: unknown): void {
  const coverage = c.obj('quality.coverage', value);
  if (!coverage) return;
  c.keys('quality.coverage', coverage, COVERAGE_KEYS);
  for (const key of COVERAGE_KEYS) {
    const figure = coverage[key];
    if (typeof figure !== 'number' || !(figure >= 0 && figure <= 100)) c.fail(`quality.coverage.${key}`, 'must be a number from 0 to 100');
  }
}

function checkExtensions(c: Check, value: unknown): void {
  const extensions = c.obj('extensions', value);
  if (!extensions) return;
  for (const [key, entry] of Object.entries(extensions)) {
    if (!NAME_RE.test(key)) c.fail(`extensions.${key}`, 'namespace must be lower-case letters, digits and hyphens');
    if (!isObj(entry)) c.fail(`extensions.${key}`, 'must be an object (extensions are namespaced: one object per owner)');
  }
}

/**
 * Validate an already-parsed value. Returns every problem found, not just the
 * first, so one edit can fix them all.
 */
export function validateManifest(input: unknown): ManifestValidation {
  const c = new Check();
  const root = c.obj('manifest', input);
  if (root) {
    c.keys('manifest', root, ['$schema', 'name', 'scope', 'features', 'layers', 'quality', 'extensions']);
    if (root.$schema !== undefined) c.str('$schema', root.$schema);
    c.str('name', root.name);
    c.str('scope', root.scope, SCOPE_RE, 'an npm scope such as "@mail-meow"');
    if (root.features !== undefined) checkFeatures(c, root.features);
    if (root.layers !== undefined) checkLayers(c, root.layers);
    if (root.quality !== undefined) checkQuality(c, root.quality);
    if (root.extensions !== undefined) checkExtensions(c, root.extensions);
  }
  return c.errors.length > 0 ? { ok: false, errors: c.errors } : { ok: true, manifest: input as FamilyManifest };
}
