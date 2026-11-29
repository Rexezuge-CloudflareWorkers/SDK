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
});
