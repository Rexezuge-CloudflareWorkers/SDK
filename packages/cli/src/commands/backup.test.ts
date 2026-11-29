import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeRepo } from '../../test-support/fixture.ts';
import { run } from '../cli.ts';
import { memoryIo } from '../io.ts';
import { backupCommand } from './backup.ts';
import type { BackupDeps } from './backup.ts';

const MANIFEST = JSON.stringify({ name: 'demo', scope: '@demo', features: { backupD1: true } });

function setup(files?: Record<string, string>): { cwd: string; outputs: () => string } {
  const cwd = makeRepo(files ?? { '.rexezuge.jsonc': MANIFEST });
  const outputFile = path.join(cwd, 'github-output');
  writeFileSync(outputFile, '');
  vi.stubEnv('GITHUB_OUTPUT', outputFile);
  return { cwd, outputs: () => readFileSync(outputFile, 'utf8') };
}

function fakeDeps(overrides: Partial<BackupDeps> = {}): BackupDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    exec: (command, args) => {
      calls.push([command, ...args].join(' '));
      return command === 'aws' && args[1] === 'ls'
        ? '2020-01-01 00:00:00 10 old.sql.xz.enc\n2999-01-01 00:00:00 10 new.sql.xz.enc\n2020-01-01 00:00:00 10 notes.txt\n'
        : 'obscured\n';
    },
    encrypt: async () => {},
    ...overrides,
  };
}

const call = async (args: string[], deps: BackupDeps, env: NodeJS.ProcessEnv = {}) => {
  const io = memoryIo();
  const code = await backupCommand(args, io, deps, env);
  return { code, out: io.stdout.join('\n'), err: io.stderr.join('\n') };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('rexezuge backup d1', () => {
  it('rejects unknown steps and a missing scope', async () => {
    const { cwd } = setup();
    for (const args of [[], ['d1'], ['s3', 'check'], ['d1', 'nope'], ['d1', 'upload', 'ftp'], ['d1', 'check', 'x', 'y']]) {
      await expect(call([...args, '--cwd', cwd], fakeDeps())).rejects.toThrow(/usage: rexezuge backup d1/);
    }
  });

  it('check publishes the destination flags, stays green with nothing configured, and fails closed without a key', async () => {
    const { cwd, outputs } = setup();
    expect((await call(['d1', 'check', '--cwd', cwd], fakeDeps())).code).toBe(0);
    expect(outputs()).toContain('s3=false');
    const s3 = { CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's', S3_BUCKET: 'b' };
    const noKey = await call(['d1', 'check', '--cwd', cwd], fakeDeps(), s3);
    expect(noKey.code).toBe(1);
    expect(noKey.err).toContain('BACKUP_ENCRYPTION_KEY is required');
    expect((await call(['d1', 'check', '--cwd', cwd], fakeDeps(), { ...s3, BACKUP_ENCRYPTION_KEY: 'x' })).code).toBe(0);
    expect(outputs()).toContain('s3=true');
  });

  it('check is a no-op when the manifest does not enable backupD1', async () => {
    const { cwd, outputs } = setup({ '.rexezuge.jsonc': JSON.stringify({ name: 'demo', scope: '@demo' }) });
    const result = await call(['d1', 'check', '--cwd', cwd], fakeDeps(), { BACKUP_ENCRYPTION_KEY: 'x' });
    expect(result.out).toContain('not enabled');
    expect(outputs()).toContain('encryption=false');
  });

  it('resolve-target picks the database, refuses a fresh or placeholder one, and checks reachability', async () => {
    const wrangler = '// jsonc\n{ "d1_databases": [{ "binding": "DB", "database_name": "demo-db", "database_id": "abc" }], }';
    const { cwd, outputs } = setup({ '.rexezuge.jsonc': MANIFEST, 'wrangler.jsonc': wrangler });
    const deps = fakeDeps();
    expect((await call(['d1', 'resolve-target', '--cwd', cwd], deps)).code).toBe(0);
    expect(outputs()).toContain('target=demo-db');
    expect(deps.calls[0]).toContain('d1 info demo-db');

    const created = await call(['d1', 'resolve-target', '--cwd', cwd], fakeDeps(), { PROVISIONED_RESOURCES: 'd1:demo-db' });
    expect(created.code).toBe(1);
    expect(created.err).toContain('holds no data');

    const unreachable = await call(
      ['d1', 'resolve-target', '--cwd', cwd],
      fakeDeps({
        exec: () => {
          throw new Error('offline');
        },
      }),
    );
    expect(unreachable).toMatchObject({ code: 1 });
    expect(unreachable.err).toContain('Unable to read D1 database');

    const missing = setup();
    expect((await call(['d1', 'resolve-target', '--cwd', missing.cwd], fakeDeps())).err).toContain('Could not read wrangler.jsonc');
  });

  it('encrypt runs the tooling step from the repo directory', async () => {
    const { cwd } = setup();
    const here = process.cwd();
    let seen = '';
    const encrypt = vi.fn(async () => {
      seen = process.cwd();
    });
    try {
      expect((await call(['d1', 'encrypt', '--cwd', cwd], fakeDeps({ encrypt }))).code).toBe(0);
    } finally {
      process.chdir(here);
    }
    expect(encrypt).toHaveBeenCalledOnce();
    expect(path.basename(seen)).toBe(path.basename(cwd));
  });

  it('upload s3 copies under <name>/production and prunes only expired backup artifacts', async () => {
    const { cwd } = setup();
    const deps = fakeDeps();
    const env = { S3_BUCKET: 'bkt', BACKUP_FILE: 'new.sql.xz.enc', BACKUP_RETENTION_DAYS: '30', S3_ENDPOINT: 'https://r2.example' };
    expect((await call(['d1', 'upload', 's3', '--cwd', cwd], deps, env)).code).toBe(0);
    expect(deps.calls[0]).toBe('aws s3 cp new.sql.xz.enc s3://bkt/demo/production/ --endpoint-url https://r2.example');
    expect(deps.calls.filter((entry) => entry.includes(' rm '))).toStrictEqual([
      'aws s3 rm s3://bkt/demo/production/old.sql.xz.enc --endpoint-url https://r2.example',
    ]);
    await expect(call(['d1', 'upload', 's3', '--cwd', cwd], deps, { S3_BUCKET: 'bkt' })).rejects.toThrow(/BACKUP_FILE must be set/);
    await expect(call(['d1', 'upload', 's3', '--cwd', cwd], deps, { ...env, BACKUP_RETENTION_DAYS: 'abc' })).rejects.toThrow(
      /BACKUP_RETENTION_DAYS/,
    );
    const noManifest = setup({ 'package.json': '{}' });
    await expect(call(['d1', 'upload', 's3', '--cwd', noManifest.cwd], deps, env)).rejects.toThrow(/\.rexezuge\.jsonc/);
  });

  it('upload webdav writes the rclone remote and prunes by age', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'rexezuge-home-'));
    vi.stubEnv('HOME', home);
    const { cwd } = setup();
    const deps = fakeDeps();
    const env = {
      WEBDAV_URL: 'https://dav.example',
      WEBDAV_USER: 'u',
      WEBDAV_PASSWORD: 'p',
      BACKUP_FILE: 'new.sql.xz.enc',
      BACKUP_RETENTION_DAYS: '7',
      WEBDAV_BASE_PATH: 'custom',
    };
    expect((await call(['d1', 'upload', 'webdav', '--cwd', cwd], deps, env)).code).toBe(0);
    const config = readFileSync(path.join(home, '.config/rclone/rclone.conf'), 'utf8');
    expect(config).toContain('[webdav]');
    expect(config).toContain('vendor = other');
    expect(config).toContain('pass = obscured');
    expect(deps.calls).toContain('rclone copyto new.sql.xz.enc webdav:custom/production/new.sql.xz.enc');
    expect(deps.calls.at(-1)).toBe('rclone delete webdav:custom/production/ -v --min-age 7d');
    const fallback = fakeDeps();
    await call(['d1', 'upload', 'webdav', '--cwd', cwd], fallback, { ...env, WEBDAV_BASE_PATH: '' });
    expect(fallback.calls).toContain('rclone mkdir webdav:demo');
    await expect(call(['d1', 'upload', 'webdav', '--cwd', cwd], deps, { WEBDAV_URL: 'x' })).rejects.toThrow(/must be set/);
    const noManifest = setup({ 'package.json': '{}' });
    await expect(call(['d1', 'upload', 'webdav', '--cwd', noManifest.cwd], deps, env)).rejects.toThrow(/\.rexezuge\.jsonc/);
    expect(existsSync(home)).toBe(true);
  });

  it('is wired into the command line with its default dependencies', async () => {
    const { cwd } = setup();
    const io = memoryIo();
    expect(await run(['backup', 'd1', 'check', '--cwd', cwd], io, { backup: fakeDeps() })).toBe(0);
    const bad = memoryIo();
    expect(await run(['backup', 'oops'], bad)).toBe(1);
    expect(bad.stderr.join('\n')).toContain('usage: rexezuge backup d1');
  });
});
