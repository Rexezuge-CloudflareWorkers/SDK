import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from './prepare-wrangler-config.ts';

const original = process.cwd();

function repo(manifestFeatures: unknown, files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'prepare-wrangler-'));
  writeFileSync(path.join(root, '.rexezuge.jsonc'), JSON.stringify({ name: 'x', scope: '@x', features: manifestFeatures }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  process.chdir(root);
  return root;
}

afterEach(() => {
  process.chdir(original);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('prepare-wrangler main', () => {
  it('copies the default template when the manifest declares no workers', () => {
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const root = repo({}, { 'apps/api/wrangler.template.jsonc': '{ "name": "api" }\n' });
    main();
    expect(readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8')).toContain('"api"');
  });

  it('prepares each features.workers entry from its own template into its own config', () => {
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const root = repo(
      { workers: [{ template: 'apps/a/t.jsonc' }, { template: 'apps/b/t.jsonc', config: 'apps/b/wrangler.jsonc' }] },
      { 'apps/a/t.jsonc': '{ "name": "a" }\n', 'apps/b/t.jsonc': '{ "name": "b" }\n' },
    );
    main();
    expect(readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8')).toContain('"a"');
    expect(readFileSync(path.join(root, 'apps/b/wrangler.jsonc'), 'utf8')).toContain('"b"');
  });

  it('refuses one WRANGLER_JSONC for several workers', () => {
    repo({ workers: [{ template: 'a.jsonc' }, { template: 'b.jsonc', config: 'b.out.jsonc' }] }, {});
    vi.stubEnv('WRANGLER_JSONC', '{}');
    expect(() => main()).toThrow(/several/);
  });

  it('names a template path that is not root-relative instead of failing as ENOENT', () => {
    repo({ workers: [{ template: 'wrangler.template.jsonc' }] }, { 'apps/api/wrangler.template.jsonc': '{}' });
    expect(() => main()).toThrow(/relative to the repo root/);
  });
});

describe('template coverage', () => {
  const template = `{
    // a comment
    "d1_databases": [{ "binding": "DB", "database_id": "x" }],
    "queues": { "producers": [{ "binding": "Q", "queue": "q" }] },
    "durable_objects": { "bindings": [{ "name": "DO", "class_name": "C" }] },
    "migrations": [{ "tag": "v1", "new_sqlite_classes": ["C"] }],
    "ai": { "binding": "AI" },
    "r2_buckets": [{ "binding": "BUCKET", "bucket_name": "b" }],
    "triggers": { "crons": ["0 * * * *"] },
    "secrets": { "required": ["API_TOKEN"] },
    "vars": { "TEAM_DOMAIN": "", "PUBLIC_BASE_URL": "" }
  }`;

  it('passes when the override carries every resource, whatever the values', () => {
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    // No d1/queue/kv here: those make prepare-wrangler call wrangler to provision them.
    const offline = template
      .split('\n')
      .filter((line) => !line.includes('"d1_databases"') && !line.includes('"queues"'))
      .join('\n');
    const override = offline.replace('"TEAM_DOMAIN": ""', '"TEAM_DOMAIN": "acme.cloudflareaccess.com"');
    repo({}, { 'apps/api/wrangler.template.jsonc': offline });
    vi.stubEnv('WRANGLER_JSONC', override);
    expect(() => main()).not.toThrow();
  });

  it('fails, naming every gap and no value, when an override lost bindings, a class, a cron, a var or a secret', () => {
    repo({}, { 'apps/api/wrangler.template.jsonc': template });
    vi.stubEnv(
      'WRANGLER_JSONC',
      '{ "d1_databases": [{ "binding": "DB", "database_id": "SECRET-ID" }], "vars": { "TEAM_DOMAIN": "hidden.example" }, "durable_objects": { "bindings": [] } }',
    );
    let message = '';
    try {
      main();
    } catch (error) {
      message = (error as Error).message;
    }
    for (const gap of [
      'queues.producers[].binding: Q',
      'durable_objects.bindings[].name: DO',
      'migrations[].new_classes: C',
      'ai.binding: AI',
    ]) {
      expect(message).toContain(gap);
    }
    for (const gap of ['r2_buckets[]: BUCKET', 'triggers.crons: 0 * * * *', 'secrets.required: API_TOKEN', 'vars: PUBLIC_BASE_URL']) {
      expect(message).toContain(gap);
    }
    expect(message).not.toContain('SECRET-ID');
    expect(message).not.toContain('hidden.example');
    expect(message).toContain('WRANGLER_VARS_PATCH_JSON');
  });

  it('is checked after the patches, so a patch can supply a missing var', () => {
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    repo({}, { 'apps/api/wrangler.template.jsonc': '{ "vars": { "A": "", "B": "" } }' });
    vi.stubEnv('WRANGLER_JSONC', '{ "vars": { "A": "1" } }');
    vi.stubEnv('WRANGLER_VARS_PATCH_JSON', '{ "B": "2" }');
    expect(() => main()).not.toThrow();
  });

  it('--check compares the config on disk with the template and writes nothing', () => {
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const root = repo({}, { 'apps/api/wrangler.template.jsonc': template, 'wrangler.jsonc': '{ "ai": { "binding": "AI" } }' });
    expect(() => main({ check: true })).toThrow(/d1_databases\[\]: DB/);
    expect(readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8')).toBe('{ "ai": { "binding": "AI" } }');
    writeFileSync(path.join(root, 'wrangler.jsonc'), template);
    expect(main({ check: true })).toStrictEqual([]);
  });

  it('--check refuses a missing config', () => {
    repo({}, { 'apps/api/wrangler.template.jsonc': template });
    expect(() => main({ check: true })).toThrow(/does not exist/);
  });
});
