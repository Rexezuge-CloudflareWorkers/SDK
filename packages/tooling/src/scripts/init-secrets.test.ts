import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from './init-secrets.ts';

const original = process.cwd();

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'init-secrets-'));
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(path.join(root, file), content);
  }
  process.chdir(root);
  return root;
}

afterEach(() => {
  process.chdir(original);
  vi.restoreAllMocks();
});

describe('init-secrets main', () => {
  it('is a no-op when the config declares no secrets_store_secrets entries', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    repo({ 'wrangler.jsonc': '{ "name": "api" }\n' });

    await expect(main()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('nothing to initialize'));
  });

  it('still refuses a missing wrangler.jsonc', async () => {
    repo({});

    await expect(main()).rejects.toThrow(/wrangler\.jsonc not found/);
  });
});
