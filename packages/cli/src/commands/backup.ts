import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { loadManifest } from '@rexezuge/tooling/manifest';
import { resolveD1Target } from '@rexezuge/tooling/scripts/backup/d1-target';
import type { D1DatabaseBinding } from '@rexezuge/tooling/scripts/backup/d1-target';
import { evaluateConfig } from '@rexezuge/tooling/scripts/backup/destination-config';
import {
  backupPrefix,
  parseS3ListRow,
  shouldDeleteBackup,
  WEBDAV_REMOTE,
  webdavTargetDir,
} from '@rexezuge/tooling/scripts/backup/destinations';
import { requireRetentionDays, retentionCutoff } from '@rexezuge/tooling/scripts/backup/naming';
import { setOutput } from '@rexezuge/tooling/scripts/lib/github-actions';
import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';

/**
 * The side effects of the backup steps, injectable so a test runs no wrangler, aws or rclone.
 */
export interface BackupDeps {
  /**
   * Run a program and return its stdout; throws on a non-zero exit.
   */
  exec(command: string, args: readonly string[]): string;
  /**
   * Compress and encrypt `backup.sql` in the working directory (`@rexezuge/tooling`'s encrypt-backup).
   */
  encrypt(): Promise<void>;
}

export const defaultBackupDeps: BackupDeps = {
  // The program name is the point of the call (aws, rclone, pnpm), resolved from PATH on the runner.
  // eslint-disable-next-line sonarjs/no-os-command-from-path
  exec: (command, args) => execFileSync(command, [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
  encrypt: async () => (await import('@rexezuge/tooling/scripts/backup/encrypt-backup')).main(),
};

const USAGE = 'usage: rexezuge backup d1 <check|resolve-target|encrypt|upload s3|upload webdav>';

function requireEnv(env: NodeJS.ProcessEnv, ...names: string[]): string[] {
  const missing = names.filter((name) => !env[name]);
  if (missing.length > 0) throw new UsageError(`${missing.join(', ')} must be set`);
  return names.map((name) => env[name] as string);
}

function check(cwd: string, io: Io, env: NodeJS.ProcessEnv): number {
  const enabled = loadManifest(cwd)?.features?.backupD1 === true;
  if (!enabled) {
    io.out('features.backupD1 is not enabled in .rexezuge.jsonc: nothing to back up.');
    for (const key of ['cloudflare', 'encryption', 's3', 'webdav']) setOutput(key, 'false');
    return 0;
  }
  const config = evaluateConfig(env);
  const flags = { cloudflare: config.cloudflare, encryption: config.encryption, s3: config.s3, webdav: config.webdav };
  for (const [key, value] of Object.entries(flags)) {
    io.out(`${value ? 'enabled ' : 'disabled'} ${key}`);
    setOutput(key, String(value));
  }
  for (const error of config.errors) io.err(`::error::${error}`);
  return config.errors.length > 0 ? 1 : 0;
}

function resolveTarget(cwd: string, io: Io, deps: BackupDeps, env: NodeJS.ProcessEnv): number {
  let config: { d1_databases?: D1DatabaseBinding[] };
  try {
    config = parseJsonc(readFileSync(path.join(cwd, 'wrangler.jsonc'), 'utf8')) as { d1_databases?: D1DatabaseBinding[] };
  } catch {
    io.err('Could not read wrangler.jsonc. Run `rexezuge prepare-wrangler` first.');
    return 1;
  }
  const target = resolveD1Target(config);
  // `d1 info` always acts on the remote database, and has no --remote flag.
  const provisioned = (env['PROVISIONED_RESOURCES'] ?? '').split(',').map((entry) => entry.trim());
  if (provisioned.some((entry) => entry.startsWith('d1:'))) {
    io.err(
      `${target.target} was created by the provisioning step in this same run, so it holds no data. Refusing to upload an empty dump as a backup.`,
    );
    return 1;
  }
  try {
    deps.exec('pnpm', ['exec', 'wrangler', 'd1', 'info', target.target, '--config', 'wrangler.jsonc', '--json']);
  } catch {
    io.err(`Unable to read D1 database "${target.target}" with the configured credentials.`);
    return 1;
  }
  io.out(`Exporting D1 database: ${target.target} (${target.databaseId})`);
  setOutput('target', target.target);
  return 0;
}

function uploadS3(cwd: string, io: Io, deps: BackupDeps, env: NodeJS.ProcessEnv): number {
  const [bucket, file] = requireEnv(env, 'S3_BUCKET', 'BACKUP_FILE') as [string, string];
  const retentionDays = requireRetentionDays(env);
  const name = loadManifest(cwd)?.name;
  if (name === undefined) throw new UsageError('upload needs .rexezuge.jsonc: its `name` is the remote prefix');
  const endpoint = env['S3_ENDPOINT'] ? ['--endpoint-url', env['S3_ENDPOINT']] : [];
  const remoteDir = `s3://${bucket}/${backupPrefix(name)}/`;
  deps.exec('aws', ['s3', 'cp', file, remoteDir, ...endpoint]);
  io.out(`Backup uploaded to S3: ${remoteDir}${file}`);
  const cutoff = retentionCutoff(new Date(), retentionDays);
  for (const line of deps.exec('aws', ['s3', 'ls', remoteDir, ...endpoint]).split('\n')) {
    const entry = parseS3ListRow(line);
    if (entry === undefined || !shouldDeleteBackup(entry, cutoff)) continue;
    io.out(`Deleting old backup: ${entry.fileName}`);
    deps.exec('aws', ['s3', 'rm', `${remoteDir}${entry.fileName}`, ...endpoint]);
  }
  return 0;
}

function uploadWebdav(cwd: string, io: Io, deps: BackupDeps, env: NodeJS.ProcessEnv): number {
  const [url, user, password, file] = requireEnv(env, 'WEBDAV_URL', 'WEBDAV_USER', 'WEBDAV_PASSWORD', 'BACKUP_FILE') as [
    string,
    string,
    string,
    string,
  ];
  const retentionDays = requireRetentionDays(env);
  const name = loadManifest(cwd)?.name;
  if (name === undefined) throw new UsageError('upload needs .rexezuge.jsonc: its `name` is the remote prefix');
  // rclone stores the password obscured (reversible), which is why the config lives outside the repo and the artifact.
  const configDir = path.join(homedir(), '.config', 'rclone');
  mkdirSync(configDir, { recursive: true });
  const obscured = deps.exec('rclone', ['obscure', password]).trim();
  const vendor = env['WEBDAV_VENDOR'] || 'other';
  writeFileSync(
    path.join(configDir, 'rclone.conf'),
    [`[${WEBDAV_REMOTE}]`, 'type = webdav', `url = ${url}`, `vendor = ${vendor}`, `user = ${user}`, `pass = ${obscured}`, ''].join('\n'),
  );
  const basePath = env['WEBDAV_BASE_PATH'] || name;
  const targetDir = webdavTargetDir(basePath, name);
  deps.exec('rclone', ['mkdir', `${WEBDAV_REMOTE}:${basePath}`]);
  deps.exec('rclone', ['mkdir', targetDir]);
  deps.exec('rclone', ['copyto', file, `${targetDir}/${file}`]);
  io.out(`Backup uploaded to WebDAV: ${targetDir}/${file}`);
  deps.exec('rclone', ['delete', `${targetDir}/`, '-v', '--min-age', `${retentionDays}d`]);
  return 0;
}

/**
 * `rexezuge backup d1 <step>`: the steps of the reusable `backup-d1` workflow, as commands.
 * `check` gates on the manifest and the secrets, `resolve-target` picks the database, `encrypt` compresses and seals
 * the dump, and `upload s3|webdav` stores it and prunes by `BACKUP_RETENTION_DAYS`. Secrets come from the environment.
 */
export async function backupCommand(
  args: readonly string[],
  io: Io,
  deps: BackupDeps = defaultBackupDeps,
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const { cwd, positionals } = parseCommand(args, {} as const);
  const [scope, step, destination, ...extra] = positionals;
  if (scope !== 'd1' || step === undefined || extra.length > 0) throw new UsageError(USAGE);
  switch (step) {
    case 'check': {
      return check(cwd, io, env);
    }
    case 'resolve-target': {
      return resolveTarget(cwd, io, deps, env);
    }
    case 'encrypt': {
      process.chdir(cwd);
      await deps.encrypt();
      return 0;
    }
    case 'upload': {
      if (destination === 's3') return uploadS3(cwd, io, deps, env);
      if (destination === 'webdav') return uploadWebdav(cwd, io, deps, env);
      throw new UsageError(USAGE);
    }
    default: {
      throw new UsageError(USAGE);
    }
  }
}
