import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from './init-secrets.ts';

const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync }));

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

describe('init-secrets: operator-supplied (external) secrets', () => {
  const VALUE = 'tg-token-9f3a:SECRET-VALUE';
  const MANIFEST = JSON.stringify({
    name: 'bridge',
    scope: '@bridge',
    features: { secrets: { 'telegram-bot-token': { source: 'external', env: 'TG_BOT_TOKEN' } } },
  });
  const WRANGLER = JSON.stringify({
    secrets_store_secrets: [
      { binding: 'TG', store_id: 'store1', secret_name: 'telegram-bot-token' },
      { binding: 'ENC', store_id: 'store1', secret_name: 'bridge-encryption-key' },
    ],
  });

  function wranglerMock(existing: string[]): { created: Array<{ args: readonly string[]; input: unknown; env: NodeJS.ProcessEnv }> } {
    const created: Array<{ args: readonly string[]; input: unknown; env: NodeJS.ProcessEnv }> = [];
    execFileSync.mockImplementation((_cmd: string, args: readonly string[], options: { input?: unknown; env: NodeJS.ProcessEnv }) => {
      if (args.includes('list')) return ['│ Name │ ID │', ...existing.map((name) => `│ ${name} │ id-1 │`)].join('\n');
      created.push({ args, input: options.input, env: options.env });
      return '';
    });
    return { created };
  }

  function everything(log: ReturnType<typeof vi.spyOn>[]): string {
    return log.flatMap((spy) => spy.mock.calls.flat()).join('\n');
  }

  afterEach(() => {
    execFileSync.mockReset();
    vi.unstubAllEnvs();
  });

  it('creates the secret from its declared variable, on stdin, and never prints the value', async () => {
    const out = [vi.spyOn(console, 'log').mockImplementation(vi.fn()), vi.spyOn(console, 'warn').mockImplementation(vi.fn())];
    repo({ 'wrangler.jsonc': WRANGLER, '.rexezuge.jsonc': MANIFEST });
    vi.stubEnv('TG_BOT_TOKEN', VALUE);
    const { created } = wranglerMock([]);

    await main();

    const tg = created.find((call) => call.args.includes('telegram-bot-token'));
    expect(tg?.input).toBe(VALUE);
    expect(JSON.stringify(created.map((call) => call.args))).not.toContain(VALUE);
    expect(everything(out)).not.toContain(VALUE);
    expect(tg?.env['TG_BOT_TOKEN']).toBeUndefined();
    const generated = created.find((call) => call.args.includes('bridge-encryption-key'));
    expect(generated?.input).not.toBe(VALUE);
  });

  it('reads the value from the EXTERNAL_SECRETS_JSON map, and keeps the map out of the wrangler children', async () => {
    const out = [vi.spyOn(console, 'log').mockImplementation(vi.fn())];
    repo({ 'wrangler.jsonc': WRANGLER, '.rexezuge.jsonc': MANIFEST });
    vi.stubEnv('EXTERNAL_SECRETS_JSON', JSON.stringify({ TG_BOT_TOKEN: VALUE, UNDECLARED: 'other-value' }));
    vi.stubEnv('TG_BOT_TOKEN', '');
    const { created } = wranglerMock([]);

    await main();

    expect(created.find((call) => call.args.includes('telegram-bot-token'))?.input).toBe(VALUE);
    for (const call of created) {
      expect(call.env['EXTERNAL_SECRETS_JSON']).toBeUndefined();
      expect(Object.values(call.env)).not.toContain('other-value');
    }
    expect(everything(out)).not.toContain(VALUE);
  });

  it('fails naming the variable, not the value, when it is missing or empty', async () => {
    repo({ 'wrangler.jsonc': WRANGLER, '.rexezuge.jsonc': MANIFEST });
    wranglerMock([]);
    vi.stubEnv('TG_BOT_TOKEN', '');
    vi.stubEnv('EXTERNAL_SECRETS_JSON', JSON.stringify({ TG_BOT_TOKEN: '', OTHER: VALUE }));

    const error = await main()
      .then(() => new Error('did not fail'))
      .catch((cause: unknown) => cause as Error);
    expect(error.message).toContain('TG_BOT_TOKEN');
    expect(error.message).toContain('telegram-bot-token');
    expect(error.message).not.toContain(VALUE);
  });

  it('does not need the variable once the secret exists, and leaves the stored value alone', async () => {
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    repo({ 'wrangler.jsonc': WRANGLER, '.rexezuge.jsonc': MANIFEST });
    vi.stubEnv('TG_BOT_TOKEN', '');
    const { created } = wranglerMock(['telegram-bot-token', 'bridge-encryption-key']);

    await main();

    expect(created).toEqual([]);
  });

  it('reports a malformed map without quoting it', async () => {
    repo({ 'wrangler.jsonc': WRANGLER, '.rexezuge.jsonc': MANIFEST });
    wranglerMock([]);
    vi.stubEnv('TG_BOT_TOKEN', '');
    for (const bad of [`{"TG_BOT_TOKEN": "${VALUE}`, `["${VALUE}"]`]) {
      vi.stubEnv('EXTERNAL_SECRETS_JSON', bad);
      const error = await main()
        .then(() => new Error('did not fail'))
        .catch((cause: unknown) => cause as Error);
      expect(error.message).toContain('EXTERNAL_SECRETS_JSON');
      expect(error.message).not.toContain(VALUE);
    }
  });

  it('still refuses an undeclared secret with no generator, pointing at the manifest', async () => {
    repo({ 'wrangler.jsonc': WRANGLER });
    wranglerMock([]);

    await expect(main()).rejects.toThrow(/features\.secrets\.telegram-bot-token/);
  });
});
