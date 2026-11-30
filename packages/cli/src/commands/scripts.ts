import path from 'node:path';
import { loadManifest } from '@rexezuge/tooling/manifest';
import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';

/**
 * The loaders for the env-driven tooling scripts, injectable so a test does not run wrangler.
 * They are imported lazily: `prepare-wrangler-config` resolves `wrangler.jsonc` from `process.cwd()` when first loaded,
 * so the command changes directory first, then imports.
 */
export interface ScriptLoaders {
  prepareWrangler(): Promise<(options?: { check?: boolean }) => unknown>;
  initSecrets(): Promise<() => Promise<unknown>>;
}

export const defaultLoaders: ScriptLoaders = {
  prepareWrangler: async () => (await import('@rexezuge/tooling/scripts/prepare-wrangler-config')).main,
  initSecrets: async () => (await import('@rexezuge/tooling/scripts/init-secrets')).main,
};

async function inRepo(cwd: string, io: Io, label: string, work: () => unknown): Promise<number> {
  process.chdir(cwd);
  try {
    await work();
    return 0;
  } catch (error: unknown) {
    io.err(`${label} failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

/**
 * `rexezuge prepare-wrangler`: materialize `wrangler.jsonc` from the template and provision what it names
 * (env: `WRANGLER_JSONC`, `WRANGLER_PATCH_JSON`, `WRANGLER_VARS_PATCH_JSON`). The config must cover the template (every
 * binding, class, cron, var and required secret it declares) or the run fails. `--check` only does that comparison
 * against the `wrangler.jsonc` on disk: no write, no provisioning, no network.
 */
export async function prepareWranglerCommand(args: readonly string[], io: Io, loaders: ScriptLoaders = defaultLoaders): Promise<number> {
  const { cwd, positionals, values } = parseCommand(args, { check: { type: 'boolean' } } as const);
  if (positionals.length > 0) throw new UsageError(`prepare-wrangler takes no arguments, got: ${positionals.join(' ')}`);
  const check = values.check === true;
  return inRepo(cwd, io, 'prepare-wrangler', async () => (await loaders.prepareWrangler())({ check }));
}

/**
 * `rexezuge init-secrets`: create the Secrets Store entries `wrangler.jsonc` declares, generate-if-absent.
 */
export async function initSecretsCommand(args: readonly string[], io: Io, loaders: ScriptLoaders = defaultLoaders): Promise<number> {
  const { cwd, positionals } = parseCommand(args, {} as const);
  if (positionals.length > 0) throw new UsageError(`init-secrets takes no arguments, got: ${positionals.join(' ')}`);
  return inRepo(cwd, io, 'init-secrets', async () => (await loaders.initSecrets())());
}

/**
 * The D1 migrations directory: `--dir`, else the manifest's `features.d1.migrationsDir`, else `migrations`.
 */
export function migrationsDirFor(cwd: string, dir: string | undefined): string {
  if (dir !== undefined) return path.resolve(cwd, dir);
  return path.resolve(cwd, loadManifest(cwd)?.features?.d1?.migrationsDir ?? 'migrations');
}
